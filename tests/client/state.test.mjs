import test from 'node:test'
import assert from 'node:assert/strict'
import { remoteChannel } from '../../runtime/controller.mjs'
import { changes, followData, chart } from '../../client/events.mjs'

test('renderer attachment diagnostics settle without a timer or an additional reader', async () => {
  const changes = []
  const state = remoteChannel(
    { revision: 'first' },
    () => {},
    (v) => changes.push(v),
  )
  const off = state.controller.watch(() => {})
  const other = state.controller.subscribe(() => {})
  assert.equal(state.observers(), 2)
  await Promise.resolve()
  assert.deepEqual(changes, [2])
  off()
  off()
  await Promise.resolve()
  assert.deepEqual(changes, [2, 1])
  other()
  await Promise.resolve()
  assert.deepEqual(changes, [2, 1, 0])
  state.end()
  assert.equal(state.observers(), 0)
})

function links() {
  const sockets = [],
    state = [],
    stops = []
  return {
    sockets,
    state,
    stops,
    options: {
      delay: 1,
      authorize: async () => {},
      connect: ({ url }, sink) => sockets.push({ ...sink, url }),
      transport: 'ws',
      onState: (s) => state.push(s),
      stop: (e) => stops.push(e),
    },
  }
}
const retry = async (check) => {
  const end = performance.now() + 1000
  while (!check()) {
    if (performance.now() > end) assert.fail('did not retry')
    await new Promise((resolve) => setTimeout(resolve, 2))
  }
}
test('a reconnected stream discards the old generation, coalesces duplicate notices and checks per-task versions', async () => {
  const { sockets, options } = links()
  const listen = changes(options)
  const shops = [],
    posts = []
  const read = (_, s) => JSON.parse(s)
  const a = listen('market', read, (n) => shops.push(n), options.stop)
  const b = listen('social', read, (n) => posts.push(n), options.stop)
  assert.equal(sockets.length, 1)
  const packet = (i, market, social) => sockets[i].packet(JSON.stringify({ market, social }))
  packet(0, 4, 1)
  packet(0, 4, 1)
  packet(0, 2, 2)
  sockets[0].disconnect('DISCONNECTED')
  await retry(() => sockets.length === 2)
  packet(0, 88, 88)
  packet(1, 4, 2)
  packet(1, 7, 4)
  assert.deepEqual(shops, [4, 7])
  assert.deepEqual(posts, [1, 2, 4])
  a()
  assert.ok(!sockets[1].signal.aborted)
  packet(1, 9, 7)
  assert.deepEqual(shops, [4, 7])
  assert.deepEqual(posts, [1, 2, 4, 7])
  b()
  assert.ok(sockets[1].signal.aborted)
})
test('denied access is terminal and produces no automatic task replay', async () => {
  const { sockets, options, stops } = links()
  const close = followData({
    ...options,
    onData: () => {},
    name: 'changes',
    authorize: async () => {
      throw Object.assign(new Error(), { code: 'FORBIDDEN' })
    },
  })
  sockets[0].disconnect()
  await retry(() => stops.length)
  assert.deepEqual(stops, ['FORBIDDEN'])
  assert.equal(sockets.length, 1)
  close()
})
test('changing chart window retires previous data and an old clock never replaces the latest value', async () => {
  const { sockets, options } = links()
  const source = chart({ ...options, decode: (_, s) => JSON.parse(s) })
  const hints = []
  source.follow((v, force) => hints.push([v, force]), options.stop)
  const read = (minutes) => source.perform({ input: { minutes } }, new AbortController().signal)
  const emit = (i, revision, asOf) => sockets[i].packet(JSON.stringify({ revision, asOf }))
  const pending = read(1)
  emit(0, 2, 10)
  assert.equal((await pending).data.asOf, 10)
  emit(0, 2, 11)
  emit(0, 2, 11)
  emit(0, 4, 9)
  emit(0, 1, 12)
  assert.equal((await read(1)).data.asOf, 11)
  const second = read(5)
  assert.ok(sockets[0].signal.aborted)
  emit(0, 7, 99)
  emit(1, 3, 15)
  assert.equal((await second).data.asOf, 15)
  assert.deepEqual(hints, [
    [2, false],
    [2, true],
    [3, false],
  ])
  source.close()
})

test('no write authority between loss of notifications and the first current watermark', async () => {
  const { sockets, options, state } = links()
  const events = []
  const read = (_, s) => JSON.parse(s)
  const listen = changes(options)
  const off = listen('market', read, (n) => events.push(n), options.stop, (up) => events.push(up))
  const packet = (i, n) => sockets[i].packet(JSON.stringify({ market: n, social: 2 }))
  try {
    packet(0, 5)
    sockets[0].disconnect('DISCONNECTED')
    await retry(() => sockets.length === 2)
    sockets[1].alive()
    packet(0, 8)
    packet(1, 4)
    assert.deepEqual(events, [5, false])
    assert.deepEqual(state, ['live', 'retry'])
    packet(1, 7)
    assert.deepEqual(events, [5, false, 7, true])
    sockets[1].disconnect('DISCONNECTED')
    await retry(() => sockets.length === 3)
    packet(2, 7)
    assert.deepEqual(events, [5, false, 7, true, false, true])
  } finally {
    off()
  }
})

test('market and feed recover independently when their opening notifications arrive out of order', async () => {
  const { sockets, options, state } = links()
  const read = (_, raw) => JSON.parse(raw)
  const listen = changes(options)
  const market = [], feed = []
  const watch = (name, log) => listen(name, read, (n) => log.push(n), options.stop, (up) => log.push(up))
  const a = watch('market', market)
  const b = watch('social', feed)
  const packet = (i, m, s) => sockets[i].packet(JSON.stringify({ market: m, social: s }))
  try {
    packet(0, 5, 7)
    sockets[0].disconnect()
    await retry(() => sockets.length === 2)
    packet(1, 6, 4)
    assert.deepEqual(market, [5, false, 6, true])
    assert.deepEqual(feed, [7, false])
    assert.deepEqual(state, ['live', 'retry'])
    packet(1, 5, 9)
    assert.deepEqual(feed, [7, false, 9, true])
    assert.deepEqual(market, [5, false, 6, true])
    assert.deepEqual(state, ['live', 'retry', 'live'])
    b()
    sockets[1].disconnect()
    await retry(() => sockets.length === 3)
    packet(2, 6, 5)
    assert.deepEqual(market, [5, false, 6, true, false, true])
  } finally {
    a()
    b()
  }
})

test('stale chart data and heartbeats cannot mark a recovering chart live', async () => {
  const { sockets, options, state } = links()
  const source = chart({ ...options, decode: (_, raw) => JSON.parse(raw) })
  const seen = []
  source.follow((n) => seen.push(n), options.stop)
  const emit = (i, revision, asOf) => sockets[i].packet(JSON.stringify({ revision, asOf }))
  try {
    const reading = source.perform({ input: { minutes: 1 } }, new AbortController().signal)
    emit(0, 9, 100)
    await reading
    sockets[0].disconnect()
    await retry(() => sockets.length === 2)
    emit(1, 8, 102)
    emit(1, 11, 99)
    sockets[1].alive()
    assert.deepEqual(state, ['live', 'retry'])
    emit(1, 9, 100)
    assert.deepEqual(state, ['live', 'retry', 'live'])
    assert.deepEqual(seen, [9])
  } finally {
    source.close()
  }
})
