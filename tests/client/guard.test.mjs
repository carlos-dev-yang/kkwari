import { test } from 'node:test'
import assert from 'node:assert/strict'
import { prepareReads } from '../../client/observation.mjs'
import { recoveryFor } from '../../adapters/recovery.mjs'
import { openSource } from '../../examples/gallery/source.mjs'
import { duplex } from '../../client/duplex.mjs'
import { verifyIdentity } from '../../client/session.mjs'
import { compose, remoteChannel } from '../../runtime/controller.mjs'

test('only one current, unambiguous, input-free recovery read can be shown', () => {
  const guidance = recoveryFor(['market.status', 'social.status'])
  const read = (action) => ({ action, access: 'read', inputSchema: { required: [] } })
  const cart = read('market.read'),
    receipt = read('market.status'),
    post = read('social.status')
  const write = { ...receipt, access: 'write' }
  const check = (actions, busy = false, code = 'TRANSPORT') => guidance({ actions, busy, code })
  assert.deepEqual(check([cart]), { confirming: false, retry: cart })
  assert.equal(check([write]).retry, undefined)
  assert.equal(check([cart, receipt]).retry, receipt)
  assert.equal(check([cart, receipt], true).retry, undefined)
  assert.equal(check([cart, receipt], false, '').retry, undefined)
  assert.equal(check([receipt, post]).retry, undefined)
  assert.equal(check([cart, read('social.read')]).retry, undefined)
  assert.equal(check([{ ...receipt, inputSchema: { required: ['id'] } }]).retry, undefined)
  for (const schema of [undefined, {}, { required: '' }, { required: null }]) {
    const item = { ...receipt, inputSchema: schema }
    assert.equal(check([item]).retry, undefined)
  }
})

test('only a Rust-planned empty read can claim a prepared response, exactly once', async () => {
  const calls = [],
    states = []
  const life = new AbortController()
  const action = 'market.read'
  const fact = { kind: 'fact', api: 1, data: { revision: 5 } }
  let result = fact
  const { prepare, perform } = prepareReads({
    core: { planRead: (k) => (k === action ? k : null) },
    signal: life.signal,
    perform: async (e, signal) => {
      assert.equal(signal, life.signal)
      calls.push(e)
      return result
    },
    notify: (s) => states.push(s),
  })
  await assert.rejects(prepare('market.order'), { code: 'NOT_ALLOWED' })
  assert.equal(calls.length, 0)
  const take = await prepare(action)
  assert.deepEqual(calls, [{ action, input: {} }])
  const actual = { action, input: {}, afterMs: 0 }
  assert.equal(await take(() => perform(actual)), fact)
  await assert.rejects(
    take(() => perform(actual)),
    { code: 'INVALID_SEQUENCE' },
  )
  for (const wrong of [{ action: 'market.order' }, { input: { sku: 'oops' } }, { afterMs: 10 }]) {
    const apply = await prepare(action)
    assert.deepEqual(await apply(() => perform({ ...actual, ...wrong })), {
      kind: 'failure',
      code: 'INVALID_RESPONSE',
    })
  }
  assert.equal(calls.length, 4)
  for (const code of ['TRANSPORT', 'TIMEOUT', 'UNAVAILABLE', 'RATE_LIMITED']) {
    result = { kind: 'failure', code }
    assert.equal(await prepare(action), null)
    assert.deepEqual(states.slice(-2), ['refresh', 'retry'])
  }
  result = { kind: 'failure', code: 'FORBIDDEN' }
  assert.equal(await (await prepare(action))(() => perform(actual)), result)
  const late = await prepare(action)
  life.abort()
  await assert.rejects(
    late(() => perform(actual)),
    { name: 'AbortError' },
  )
  const n = calls.length
  await assert.rejects(prepare(action), { name: 'AbortError' })
  assert.equal(calls.length, n)
})

test('only an exact duplicate at the same data version can be coalesced', async () => {
  let wire
  const connect = openSource({
    root: '/v1/gallery/',
    transport: 'ws',
    actor: 'viewer',
    fullSnapshots: true,
    link: (_, h) => {
      wire = h
    },
    decode: (_, raw) => JSON.parse(raw),
  })
  const frame = (revision, total) => wire.packet(JSON.stringify({ kind: 'frame', data: { total, revision } }))
  await frame(3, 1)
  const source = await connect
  const seen = [],
    ended = []
  source.follow(
    (rev) => seen.push(rev),
    (code) => ended.push(code),
  )
  await frame(3, 1)
  await frame(1, 0)
  await frame(5, 3)
  await frame(5, 4)
  await frame(6, 1)
  assert.deepEqual(seen, [3, 5])
  assert.deepEqual(ended, ['INVALID_RESPONSE'])
  assert.ok(wire.signal.aborted)
})

test('an old link cannot complete a write and only a receipt lookup waits across reconnect', async () => {
  const life = new AbortController()
  const sent = [],
    up = [],
    links = [],
    hints = [],
    statuses = [],
    stops = []
  const unseen = Promise.withResolvers()
  let authorizations = 0
  const source = await duplex({
    signal: life.signal,
    authorize: async () => {
      authorizations++
    },
    onState: (s) => statuses.push(s),
    recoveries: ['gallery.status'],
    acquire: async ({ fullSnapshots }) => {
      assert.equal(fullSnapshots, true)
      const i = links.length
      return {
        follow(hint, lost) {
          links.push({ hint, lost })
          hint(i + 1)
          return () => {}
        },
        perform({ action }) {
          sent.push([i, action])
          return i === 0 ? unseen.promise : { kind: 'fact', data: { source: i } }
        },
      }
    },
  })
  const off = source.follow(
    (n) => hints.push(n),
    (c) => stops.push(c),
    (v) => up.push(v),
  )
  const send = (action) => source.perform({ action }, life.signal)
  const write = send('gallery.cast')
  links[0].lost('DISCONNECTED')
  assert.deepEqual(await send('gallery.cast'), { kind: 'failure', code: 'TRANSPORT' })
  assert.deepEqual(await send('gallery.read'), { kind: 'failure', code: 'TRANSPORT' })
  const lookup = send('gallery.status')
  const actual = await lookup
  links[0].hint(50)
  links[0].lost('FORBIDDEN')
  unseen.resolve({ kind: 'fact', data: { source: 0 } })
  assert.deepEqual(await write, { kind: 'failure', code: 'TRANSPORT' })
  assert.deepEqual(actual, { kind: 'fact', data: { source: 1 } })
  assert.deepEqual(sent, [
    [0, 'gallery.cast'],
    [1, 'gallery.status'],
  ])
  assert.deepEqual(up, [false, true])
  assert.deepEqual(statuses, ['live', 'retry', 'live'])
  assert.deepEqual(hints, [1, 2])
  assert.equal(authorizations, 1)
  assert.deepEqual(stops, [])
  off()
  off()
})

test('reconnected identity compares grant sets, without accepting changed or duplicate grants', () => {
  const permissions = { gallery: ['audience', 'voter'], market: ['customer'] }
  const previous = { actor: 'seoyun', permissions }
  verifyIdentity(previous, {
    actor: 'seoyun',
    permissions: { market: ['customer'], gallery: ['voter', 'audience'] },
  })
  for (const next of [
    { actor: 'daon', permissions },
    { actor: 'seoyun', permissions: { gallery: ['audience'] } },
    { actor: 'seoyun', permissions: { ...permissions, gallery: ['audience', 'audience'] } },
    { actor: 'seoyun', permissions: { ...permissions, gallery: ['audience', 'voter', 'curator'] } },
    { actor: 'seoyun', permissions: { ...permissions, pulse: ['observer'] } },
  ])
    assert.throws(() => verifyIdentity(previous, next), { code: 'FORBIDDEN' })
})

test('a composite reader has independent lifetimes and zero listeners do not stop synchronization', async () => {
  const sizes = []
  const state = (n) => ({ revision: String(n), rows: [{ n }], actions: [], busy: false })
  const a = remoteChannel(state(1), () => {}),
    b = remoteChannel(state(1), () => {})
  const { controller: c, close } = compose({ a: a.controller, b: b.controller }, (n) => sizes.push(n))
  const s = c.select((v) => v.a)
  const values = []
  const cancel = s.watch((v) => values.push(v?.rows[0].n))
  await Promise.resolve()
  b.update(state(2))
  assert.deepEqual(values, [1])
  cancel()
  await Promise.resolve()
  a.update(state(3))
  b.update(state(4))
  const stop = c.watch((v) => {
    if (v.a) values.push(v.a.rows[0].n, v.b.rows[0].n)
  })
  await Promise.resolve()
  assert.deepEqual(values, [1, 3, 4])
  close()
  stop()
  await Promise.resolve()
  assert.deepEqual(sizes, [1, 0, 1, 0])
  assert.equal(a.observers() + b.observers(), 0)
  assert.deepEqual(c.getSnapshot(), {})
})

test('only the matching status receipt at this owner completes feedback, without holding a reader', async () => {
  const { trackReceipts, confirmed } = await import('../../adapters/recovery.mjs')
  const status = { action: 'social.status', access: 'read', inputSchema: { required: [] } }
  const write = { action: 'social.publish', access: 'write' }
  const failed = { code: 'TRANSPORT', actions: [status], busy: false }
  const ok = { actions: [write], busy: false }
  const intro = recoveryFor([status.action])
  const setup = () => {
    const life = new AbortController()
    const calls = []
    const owner = trackReceipts(
      {
        controller: {
          send: async (op, response) => {
            calls.push(op.action)
            return Object.freeze({ ...response })
          },
        },
        close: () => life.abort(),
      },
      intro,
      life.signal,
    )
    return { ...owner, life, calls }
  }
  const a = setup(),
    b = setup()
  const first = await a.controller.send(write, failed)
  const form = new AbortController()
  const other = confirmed(first, form.signal)
  let done = false
  const feedback = confirmed(first).then((v) => {
    done = true
    return v
  })
  const second = await b.controller.send(write, failed)
  await b.controller.send(status, ok)
  assert.equal(await confirmed(second), true)
  await a.controller.send(status, failed)
  form.abort()
  assert.equal(await other, false)
  assert.equal(done, false)
  const accepted = await a.controller.send(status, ok)
  assert.equal(await confirmed(accepted), true)
  assert.equal(await feedback, true)
  assert.equal(first.code, 'TRANSPORT')
  assert.deepEqual(a.calls, ['social.publish', 'social.status', 'social.status'])
  for (const end of ['close', 'abort', 'other', 'not-found']) {
    const x = setup()
    const unresolved = confirmed(await x.controller.send(write, failed))
    if (end === 'close') x.close()
    if (end === 'abort') x.life.abort()
    if (end === 'other') await x.controller.send({ ...status, action: 'social.read' }, ok)
    if (end === 'not-found') await x.controller.send(status, { code: 'NOT_FOUND', busy: false, actions: [] })
    assert.equal(await unresolved, false, end)
    x.close()
  }
  a.close()
  b.close()
})

test('before the first ballot only one authorized redial is allowed, never a command', async () => {
  for (const [reason, denial, expected] of [
    ['DISCONNECTED', null, ['acquire', 'retry', 'authorize', 'acquire']],
    ['TIMEOUT', 'FORBIDDEN', ['acquire', 'retry', 'authorize']],
    ['UNAVAILABLE', 'INVALID_RESPONSE', ['acquire', 'retry', 'authorize']],
    ['FORBIDDEN', null, ['acquire']],
    ['INVALID_RESPONSE', null, ['acquire']],
    ['CLOSED', null, ['acquire']],
  ]) {
    const events = []
    const life = new AbortController()
    const attempt = duplex({
      signal: life.signal,
      authorize: async (signal) => {
        events.push('authorize')
        assert.equal(signal.aborted, false)
        if (denial) throw Object.assign(Error(), { code: denial })
      },
      onState: (status) => events.push(status),
      recoveries: ['gallery.status'],
      acquire: async () => {
        events.push('acquire')
        throw Object.assign(Error(), { code: reason })
      },
    })
    await assert.rejects(attempt, { code: denial ?? reason })
    assert.deepEqual(events, expected)
    life.abort()
  }
})
test('closing the document during the initial retry cancels the next handshake', async () => {
  const events = []
  const life = new AbortController()
  const attempt = duplex({
    signal: life.signal,
    authorize: async () => events.push('authorize'),
    onState: (status) => {
      events.push(status)
      life.abort()
    },
    acquire: async () => {
      events.push('acquire')
      throw Object.assign(Error(), { code: 'DISCONNECTED' })
    },
  })
  await assert.rejects(attempt)
  assert.deepEqual(events, ['acquire', 'retry'])
})
test('a failed synchronous socket construction closes the pending first-frame wait', async () => {
  await assert.rejects(
    openSource({
      transport: 'ws',
      link() {
        throw Object.assign(Error(), { code: 'FORBIDDEN' })
      },
    }),
    { code: 'FORBIDDEN' },
  )
})

test('a stale or conflicting transport cannot replace the confirmed source or receive a write', async () => {
  const life = new AbortController()
  const frames = [
    { revision: 5, n: 2 },
    { revision: 4, n: 1 },
    { revision: 5, n: 4 },
    { revision: 6, n: 4 },
    { revision: 5, n: 2 },
    { revision: 5, n: 2 },
  ]
  let busy = false
  const active = [],
    writes = [],
    transitions = [],
    waiting = Promise.withResolvers()
  const link = await duplex({
    transport: 'ws',
    signal: life.signal,
    recoveries: [],
    onState: (state, mode) => transitions.push([state, mode]),
    authorize: async () => {},
    idle: () => !busy,
    acquire: async ({ transport }) => {
      const i = active.length
      active.push(transport)
      const release = () => {
        active[i] = null
      }
      if (i === 4) await waiting.promise
      return {
        latestFrame: () => frames[i],
        close: release,
        follow(hint) {
          hint(frames[i].revision)
          return release
        },
        async perform() {
          writes.push(i)
          return { kind: 'fact' }
        },
      }
    },
  })
  const off = link.follow(() => {}, assert.fail, assert.fail)
  await assert.rejects(link.switchTransport('http'), { code: 'INVALID_INPUT' })
  await link.switchTransport('ws')
  assert.deepEqual(active, ['ws'])
  for (const code of ['STALE_VIEW', 'INVALID_RESPONSE', 'STALE_VIEW']) {
    await assert.rejects(link.switchTransport('sse'), { code })
    assert.deepEqual(active.filter(Boolean), ['ws'])
    await link.perform({ action: 'gallery.cast' }, life.signal)
  }
  const swapping = link.switchTransport('sse')
  await Promise.resolve()
  await assert.rejects(link.switchTransport('sse'), { code: 'BUSY' })
  busy = true
  waiting.resolve()
  await assert.rejects(swapping, { code: 'BUSY' })
  assert.deepEqual(active.filter(Boolean), ['ws'])
  busy = false
  await link.switchTransport('sse')
  assert.deepEqual(active.filter(Boolean), ['sse'])
  await link.perform({ action: 'gallery.cast' }, life.signal)
  assert.deepEqual(writes, [0, 0, 0, 5])
  assert.deepEqual(transitions, [
    ['live', 'ws'],
    ['live', 'sse'],
  ])
  off()
  assert.deepEqual(active.filter(Boolean), [])
})
