import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { timedRealtime } from '../adapters/realtime.mjs'

const makeView = (n, enabled = true) => ({
  protocol: 'kkwari.view/1',
  lang: 'ko',
  revision: 'r.' + n,
  busy: !enabled,
  rows: [{ n }],
  columns: [],
  actions: enabled ? [{ action: 'gallery.cast', access: 'write' }] : [],
})
const protocol = 'kkwari.stream/1'
async function open(t, extras = {}) {
  const sends = [],
    links = []
  const owner = await timedRealtime({
    backoff: 1,
    connect(link) {
      links.push(link)
      const id = 'task' + links.length
      queueMicrotask(() =>
        link.packet(JSON.stringify({ protocol, id, seq: 1, kind: 'view', view: makeView(1) })),
      )
      return (bytes, id) => {
        sends.push({ bytes: JSON.parse(bytes), id })
      }
    },
    ...extras,
  })
  t.after(owner.close)
  const push = (d) => links.at(-1).packet(JSON.stringify({ protocol, id: 'task' + links.length, ...d }))
  return { ...owner, sends, links, push }
}
test('unsafe JS input never crosses the link and only names advertised fields', async (t) => {
  const { controller, push, sends } = await open(t)
  const view = makeView(2)
  view.actions[0].inputSchema = { properties: { sku: { type: 'string' } } }
  push({ seq: 2, kind: 'view', view })
  const before = controller.getSnapshot()
  const send = (input) => controller.send(before.actions[0], input)
  for (const [input, code, path] of [
    [{ sku: 1.5 }, 'INVALID_TYPE', '$.input.sku'],
    [{ sku: 2 ** 53 }, 'OUT_OF_RANGE', '$.input.sku'],
    [{ secret: 1.5 }, 'INVALID_TYPE', '$'],
    [{ secret: { sku: 1.5 } }, 'INVALID_TYPE', '$'],
  ]) await assert.rejects(send(input), { code, path })
  for (const sku of [NaN, Infinity, -0, undefined, () => {}])
    await assert.rejects(send({ sku }), { code: 'INVALID_INPUT' })
  let reads = 0
  await assert.rejects(send({ get sku() { reads++; return 1 } }), { code: 'INVALID_INPUT' })
  assert.equal(reads, 0)
  assert.deepEqual(sends, [])
  assert.equal(controller.getSnapshot(), before)
})

test('no UI, wait for 200 updates before the exact acknowledgment. The store never rewinds', async (t) => {
  const { controller: c, sends, push } = await open(t)
  const promise = c.send(c.getSnapshot().actions[0], { sku: 'blue' })
  assert.equal(sends.length, 1)
  const output = []
  c.watch((v) => {
    if (v.revision) output.push(v.rows[0].n)
  })
  push({ seq: 2, kind: 'view', view: makeView(2), settles: 1 })
  for (let seq = 3; seq <= 202; seq++) push({ seq, kind: 'view', view: makeView(seq) })
  push({ seq: 203, kind: 'result', call: 1, at: 2 })
  const receipt = await promise
  assert.equal(receipt.rows[0].n, 2)
  assert.ok(Object.isFrozen(receipt.rows[0]))
  assert.equal(c.getSnapshot().rows[0].n, 202)
  assert.equal(c.isCurrent(receipt), false)
  // One additional notification releases controls on the current row.
  assert.deepEqual(output, [...Array.from({ length: 202 }, (_, i) => i + 1), 202])
  await assert.rejects(c.send(receipt.actions[0]), { code: 'STALE_VIEW' })
})
test('lost connection invalidates offers even with the same revision and no subscriber; queued callbacks cannot resurrect them', async (t) => {
  const { controller: c, sends, links } = await open(t)
  const stale = c.getSnapshot().actions[0]
  const promise = c.send(stale, { sku: 'blue' })
  links[0].disconnect()
  await assert.rejects(promise, { code: 'RESULT_UNKNOWN' })
  assert.equal(c.getSnapshot().code, 'RECONNECTING')
  assert.deepEqual(c.getServerSnapshot().rows, [])
  await delay(25)
  assert.equal(links.length, 2)
  assert.equal(sends.length, 1)
  links[0].packet(JSON.stringify({ protocol, id: 'task1', kind: 'view', seq: 2, view: makeView(8) }))
  assert.equal(c.getSnapshot().rows[0].n, 1)
  await assert.rejects(c.send(stale), { code: 'STALE_VIEW' })
  assert.equal(sends.length, 1)
})
test('missing and repeated sequence, wrong epoch, false command ID, bad body or contradictory controls clear the replica', async (t) => {
  for (const part of [
    { seq: 3 },
    { seq: 1 },
    { id: 'other' },
    { seq: '2' },
    { protocol: 'kkwari.stream/99' },
    { view: { ...makeView(2), protocol: 'kkwari.view/99' } },
    { view: { ...makeView(2), busy: 'false' } },
    { kind: 'result', call: 1, at: 1 },
    { view: { ...makeView(1), actions: [] } },
  ]) {
    const { controller: c, push } = await open(t)
    push({ kind: 'view', seq: 2, view: makeView(2), ...part })
    assert.deepEqual(c.getSnapshot().rows, [], JSON.stringify(part))
  }
})
test('wrong completion and revoked credentials never resolve a write or leave executable actions', async (t) => {
  for (const packet of [
    { kind: 'end', code: 'FORBIDDEN' },
    { kind: 'result', call: 2, at: 2 },
    { kind: 'result', call: 1, at: 1 },
  ]) {
    const { controller: c, push, links } = await open(t)
    const cmd = c.send(c.getSnapshot().actions[0])
    push({ seq: 2, kind: 'view', view: makeView(2) })
    push({ seq: 3, ...packet })
    await assert.rejects(cmd, { code: packet.code ?? 'RESULT_UNKNOWN' })
    assert.equal(links[0].signal.aborted, true)
    assert.deepEqual(c.getSnapshot().actions, [])
    assert.deepEqual(c.getServerSnapshot().rows, [])
  }
})
test('lock only this task while awaiting a receipt even when newer actions are already on the wire', async (t) => {
  const { controller: c, sends, push } = await open(t)
  const read = () => c.getSnapshot()
  const intent = read().actions[0]
  const sent = c.send(intent)
  assert.equal(read().busy, true)
  assert.deepEqual(read().actions, [])
  await assert.rejects(c.send(intent), { code: 'BUSY' })
  push({ seq: 2, kind: 'view', view: makeView(2), settles: 1 })
  push({ seq: 3, kind: 'view', view: makeView(3) })
  assert.equal(read().rows[0].n, 3)
  assert.equal(read().busy, true)
  assert.deepEqual(read().actions, [])
  push({ seq: 4, kind: 'result', at: 2, call: 1 })
  assert.equal((await sent).rows[0].n, 2)
  assert.equal(read().rows[0].n, 3)
  assert.equal(read().busy, false)
  const next = read().actions[0]
  const rejected = c.send(next)
  push({ seq: 5, kind: 'rejected', call: 2, code: 'INVALID_TYPE', path: '$.input.sku' })
  await assert.rejects(rejected, { code: 'INVALID_TYPE', path: '$.input.sku' })
  assert.equal(read().actions[0], next)
  assert.equal(read().busy, false)
  assert.equal(sends.length, 2)
})

test('gaps and duplicates reauthorize from an empty replica, with bounded flapping and no replay', async (t) => {
  const { controller: c, push, links, sends } = await open(t, { retries: 2 })
  const first = c.send(c.getSnapshot().actions[0])
  push({ seq: 3, kind: 'view', view: makeView(3) })
  assert.equal(c.getSnapshot().code, 'RECONNECTING')
  await assert.rejects(first, { code: 'RESULT_UNKNOWN' })
  await delay(25)
  assert.equal(links.length, 2)
  assert.equal(c.getSnapshot().rows[0].n, 1)
  push({ seq: 1, kind: 'ping' })
  assert.equal(c.getSnapshot().code, 'RECONNECTING')
  await delay(25)
  assert.equal(links.length, 3)
  links.at(-1).disconnect()
  await delay(25)
  assert.equal(links.length, 3)
  assert.equal(c.getSnapshot().code, 'DISCONNECTED')
  assert.equal(sends.length, 1)
})
test('invalid envelopes, malformed values and extra data never reach an observer or cause retries', async (t) => {
  for (const mutate of [
    (p) => ({ ...p, actor: 'curator' }),
    (p) => ({ ...p, seq: '2' }),
    (p) => ({ ...p, kind: 'ping' }),
    (p) => ({ ...p, view: { ...p.view, debug: 123 } }),
    (p) => ({ ...p, view: { ...p.view, busy: true } }),
    (p) => ({ ...p, view: { ...p.view, actions: [...p.view.actions, ...p.view.actions] } }),
    (p) => ({ ...p, view: { ...p.view, rows: [42] } }),
    (p) => ({ ...p, view: { ...p.view, rows: [{ n: 1.2 }] } }),
    (p) => ({ ...p, view: { ...p.view, columns: [{ name: 'x' }] } }),
    (p) => JSON.stringify(p).replace('"seq":2', '"s\\u0065q":1,"seq":2'),
    (p) => JSON.stringify(p).replace('"n":2', '"n":999,"n":2'),
    (p) => JSON.stringify(p).replace('"n":2', '"n":2.0'),
    (p) => JSON.stringify(p).replace('"seq":2', '"seq":2e0'),
  ]) {
    const { controller: c, links } = await open(t)
    const msg = mutate({ protocol, id: 'task1', kind: 'view', seq: 2, view: makeView(2) })
    const seen = []
    c.watch((v) => seen.push(v.rows[0]?.n))
    links[0].packet(typeof msg === 'string' ? msg : JSON.stringify(msg))
    assert.equal(c.getSnapshot().code, 'INVALID_RESPONSE', String(mutate))
    assert.deepEqual(seen, [1, undefined])
    assert.equal(links.length, 1)
  }
})
test('legitimate escaped text and structural whitespace survive strict decoding', async (t) => {
  const { controller: c, links } = await open(t)
  const view = makeView(2)
  view.rows = [{ n: 2, s: '이것도 : 123.4e5 "입니다", [12.0] \\ \\n 키워드' }]
  links[0].packet(JSON.stringify({ protocol, id: 'task1', kind: 'view', seq: 2, view }, null, 2))
  assert.deepEqual(c.getSnapshot(), view)
})

test('owner diagnostics count actual listeners without driving or reading the replica', async (t) => {
  const { controller: c, inspect, push, close } = await open(t)
  assert.equal(c.inspect, undefined)
  assert.deepEqual(inspect(), { generation: 1, seq: 1, observers: 0, connected: true, pending: false })
  assert.ok(Object.isFrozen(inspect()))
  const input = c.getSnapshot().actions[0]
  const off = c.watch(() => {}),
    unsub = c.select((v) => v.rows).subscribe(() => {}),
    stream = c.changes()
  assert.equal(inspect().observers, 3)
  off()
  unsub()
  await stream.return()
  const ack = c.send(input)
  assert.equal(inspect().pending, true)
  push({ seq: 2, kind: 'view', view: makeView(2), settles: 1 })
  assert.deepEqual(inspect(), { generation: 1, seq: 2, observers: 0, connected: true, pending: true })
  push({ seq: 3, kind: 'result', call: 1, at: 2 })
  await ack
  assert.equal(inspect().pending, false)
  close()
  assert.deepEqual(inspect(), { generation: 1, seq: 0, observers: 0, connected: false, pending: false })
})

test('a live Worker port stays offline until a revisioned RECONNECTING view recovers', async (t) => {
  const { controller: c, inspect, push, links, sends } = await open(t)
  const offline = { ...makeView(1), revision: 'r.1.offline1', code: 'RECONNECTING', actions: [], rows: [] }
  push({ seq: 2, kind: 'view', view: offline })
  assert.equal(c.getSnapshot().revision, offline.revision)
  assert.equal(inspect().connected, false)
  push({ seq: 3, kind: 'ping' })
  assert.equal(inspect().connected, false)
  push({ seq: 4, kind: 'view', view: makeView(2) })
  assert.equal(inspect().connected, true)
  assert.equal(links.length, 1)
  let retiring
  c.watch((view) => {
    if (!view.revision) retiring = inspect().connected
  })
  push({ seq: 5, kind: 'end', code: 'FORBIDDEN' })
  assert.equal(retiring, false, 'retired even before the link is released')
  push({ seq: 6, kind: 'view', view: makeView(3) })
  assert.equal(inspect().connected, false)
  assert.deepEqual(c.getSnapshot().rows, [])
  assert.deepEqual(sends, [])
})

test('a late result must refer to one already published completion for its own active call', async (t) => {
  const view = (seq, settles) => ({ seq, kind: 'view', view: makeView(seq), settles })
  const result = { seq: 5, kind: 'result', at: 3, call: 1 }
  const ping = { seq: 2, kind: 'ping' }
  for (const packets of [
    [ping, view(3), view(4), { ...result, at: 2, view: makeView(999) }],
    [ping, view(3), view(4), { ...result, view: makeView(999) }],
    [ping, view(3, 1), view(4), { ...result, view: makeView(999) }],
    [ping, view(3, 1), view(4), { ...result, at: 2 }],
    [ping, view(3, 1), view(4), { ...result, at: 4 }],
    [ping, view(3), view(4), result],
    [ping, view(3, 1), view(4, 1)],
    [ping, view(3, 2)],
    [ping, { ...view(3, 1), view: makeView(3, false) }],
    [ping, view(3, 1), { seq: 4, kind: 'rejected', call: 1, code: 'STALE_VIEW' }],
  ]) {
    const { controller: c, push, sends } = await open(t)
    const seen = []
    const off = c.watch((v) => seen.push(v.rows[0]?.n))
    const write = c.send(c.getSnapshot().actions[0])
    for (const p of packets) push(p)
    await assert.rejects(write, { code: 'RESULT_UNKNOWN' })
    assert.equal(c.getSnapshot().code, 'INVALID_RESPONSE')
    assert.deepEqual(c.getSnapshot().rows, [])
    assert.equal(seen.includes(999), false)
    assert.equal(sends.length, 1)
    off()
  }
  const stray = await open(t)
  stray.push(view(2, 1))
  assert.equal(stray.controller.getSnapshot().code, 'INVALID_RESPONSE')
})
test('pings, observation-only frames, and accepted actions never turn into new offers on a receipt', async (t) => {
  const { controller: c, push } = await open(t)
  const write = c.send(c.getSnapshot().actions[0])
  push({ seq: 2, kind: 'view', view: makeView(2) })
  push({ seq: 3, kind: 'view', view: makeView(3), settles: 1 })
  push({ seq: 4, kind: 'ping' })
  push({ seq: 5, kind: 'result', call: 1, at: 3 })
  const receipt = await write
  assert.equal(receipt.rows, c.getSnapshot().rows)
  assert.equal(c.isCurrent(receipt), true)
  assert.equal(receipt.rows[0].n, 3)
  await assert.rejects(c.send(receipt.actions[0]), { code: 'STALE_VIEW' })
})

test('a synchronous connector installs its sender before a subscriber can dispatch after reconnect', async (t) => {
  const links = [],
    sent = [],
    results = []
  const owner = await timedRealtime({
    retries: 1,
    backoff: 0,
    connect(sink) {
      links.push(sink)
      const id = 'local-' + links.length
      const emit = (packet) => sink.packet(JSON.stringify({ protocol, id, ...packet }))
      emit({ seq: 1, kind: 'view', view: makeView(links.length) })
      return (raw) => {
        const { call } = JSON.parse(raw)
        sent.push([id, call])
        emit({ seq: 2, kind: 'view', settles: call, view: makeView(3) })
        emit({ seq: 3, kind: 'result', at: 2, call })
      }
    },
  })
  t.after(owner.close)
  const c = owner.controller
  const done = Promise.withResolvers()
  c.watch((v) => {
    if (!v.busy && v.rows[0]?.n === 2 && !results.length) {
      results.push(
        c.send(v.actions[0]).then(
          (r) => r.rows[0].n,
          (e) => e.code,
        ),
      )
      done.resolve()
    }
  })
  links[0].disconnect()
  await done.promise
  assert.deepEqual(await Promise.all(results), [3])
  assert.deepEqual(sent, [['local-2', 1]])
  assert.equal(c.getSnapshot().rows[0].n, 3)
})

test('abort from send diagnostics prevents a later transport call and an async trace failure stays local', async (t) => {
  const life = new AbortController()
  const errors = t.mock.method(console, 'error', () => {})
  const { controller: c, sends } = await open(t, {
    signal: life.signal,
    trace: async ({ kind }) => {
      if (kind === 'send') life.abort()
      if (kind === 'view') throw Error('observer detail')
    },
  })
  await assert.rejects(c.send(c.getSnapshot().actions[0]), { code: 'CLOSED' })
  assert.equal(sends.length, 0)
  assert.deepEqual(c.getSnapshot().rows, [])
  await delay(0)
  assert.equal(errors.mock.callCount(), 1)
  assert.doesNotMatch(String(errors.mock.calls[0].arguments), /observer detail/)
})
