// Resource limits are asserted independently of the transport constants.
// Held readers deliberately ignore abort until the test releases them.
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import test from 'node:test'
import { orderQueries } from '../../client/query.mjs'
import { historyReader, serveQuery } from '../../client/query-worker.mjs'

const result = (promise) => promise.catch((e) => e.code ?? e.name)
const request = (call) => ({ type: 'relay.query/1', key: 'shop', call, input: { cursor: 'first' } })

function receiver(fail = false) {
  return {
    replies: [],
    closed: 0,
    close() { this.closed++ },
    postMessage(data) {
      if (fail) throw Error('disconnected reply port')
      this.replies.push(data)
    },
  }
}

// Fake only the transferable endpoints. Count allocation, disposal and
// blocked sends even when either postMessage throws before transfer.
function documentSide(t) {
  const owner = new AbortController()
  const channels = []
  const messages = []
  const real = globalThis.MessageChannel
  globalThis.MessageChannel = class {
    constructor() {
      this.port1 = receiver()
      this.port2 = receiver()
      channels.push(this)
    }
  }
  t.after(() => {
    owner.abort()
    globalThis.MessageChannel = real
  })
  const worker = { postMessage(data) { messages.push(data) } }
  const { orderHistory } = orderQueries(worker, owner.signal)
  const read = (options) => result(orderHistory(undefined, options))
  const reply = (i, value) => {
    const { call } = messages.filter((m) => m.input)[i]
    channels[i].port1.onmessage?.({ data: { call, value } })
  }
  function released() {
    assert.equal(getEventListeners(owner.signal, 'abort').length, 0)
    for (const { port1, port2 } of channels) {
      assert.equal(port1.closed, 1)
      assert.equal(port2.closed, 1)
      assert.equal(port1.onmessage, null)
      assert.equal(port1.onmessageerror, null)
    }
  }
  return { owner, worker, read, channels, messages, reply, released }
}

test('four pending calls, no overflow ports, immediate reuse, independent shutdown', async (t) => {
  const { owner, read, channels, messages, reply, released } = documentSide(t)
  const deadlines = t.mock.method(globalThis, 'setTimeout')
  const cleared = t.mock.method(globalThis, 'clearTimeout')
  const a = new AbortController()
  const pending = [read({ signal: a.signal }), read(), read(), read()]
  const extra = Array.from({ length: 100 }, () => read())
  assert.equal(channels.length, 4)
  assert.equal(messages.length, 4)
  assert.equal(deadlines.mock.callCount(), 4)
  assert.deepEqual(await Promise.all(extra), Array(100).fill('BUSY'))
  a.abort()
  const replacement = read()
  assert.equal(channels.length, 5)
  assert.equal(await pending[0], 'CANCELLED')
  assert.equal(getEventListeners(a.signal, 'abort').length, 0)
  reply(0, { entries: ['lost'] })
  reply(4, { entries: ['new'] })
  assert.deepEqual(await replacement, { entries: ['new'] })
  reply(1, { entries: ['other'] })
  assert.deepEqual(await pending[1], { entries: ['other'] })
  owner.abort('FORBIDDEN')
  reply(2, { entries: ['late'] })
  assert.deepEqual(await Promise.all(pending.slice(2)), ['FORBIDDEN', 'FORBIDDEN'])
  assert.equal(await read(), 'FORBIDDEN')
  assert.equal(channels.length, 5)
  assert.deepEqual(
    new Set(cleared.mock.calls.map((c) => c.arguments[0])),
    new Set(deadlines.mock.calls.map((c) => c.result)),
  )
  released()
})

test('query options require a real signal and no hidden control fields', async (t) => {
  const { read, channels, messages, reply, released } = documentSide(t)
  let evaluated = false
  const getter = { get signal() { evaluated = true } }
  const signal = new AbortController().signal
  const invalid = [
    null, [], 1, false, '', 'x', { actor: 'daon' }, { [Symbol()]: true },
    { signal: null }, { signal: 0 }, { signal: false }, { signal: '' }, { signal: {} },
    { signal: { aborted: true } }, { signal: Object.create(AbortSignal.prototype) },
    { signal: Object.assign({}, signal) }, { signal: Object.create(signal) },
    { signal: new AbortController() }, Object.create({ signal: undefined }),
    Object.defineProperty({}, 'signal', { value: new AbortController().signal }), getter,
  ]
  const attempts = invalid.map(read)
  assert.equal(channels.length, 0)
  assert.equal(messages.length, 0)
  assert.equal(evaluated, false)
  assert.deepEqual(await Promise.all(attempts), invalid.map(() => 'INVALID_INPUT'))
  const stopped = new AbortController()
  stopped.abort()
  Object.defineProperty(stopped.signal, 'aborted', { value: false })
  const cancelled = read({ signal: stopped.signal })
  assert.equal(channels.length, 0)
  assert.equal(await cancelled, 'CANCELLED')
  const ok = read({})
  reply(0, { entries: [] })
  assert.deepEqual(await ok, { entries: [] })
  const live = new AbortController()
  for (const key of ['aborted', 'addEventListener', 'removeEventListener'])
    Object.defineProperty(live.signal, key, { get() { evaluated = true } })
  const hidden = read({ signal: live.signal })
  live.abort()
  assert.equal(await hidden, 'CANCELLED')
  assert.equal(evaluated, false)
  released()
})

test('a revoked signal wrapper cannot prevent port and owner cleanup', async (t) => {
  const { read, channels, reply, released } = documentSide(t)
  const { proxy, revoke } = Proxy.revocable(new AbortController().signal, {})
  const page = read({ signal: proxy })
  revoke()
  // Some engines reject the wrapper up front. In Node the signal getter can
  // accept it until revocation. Neither case may strand a channel.
  if (channels.length) reply(0, { entries: ['late'] })
  assert.equal(await page, 'INVALID_INPUT')
  released()
})

test('the document can cancel and expire a query without Worker-only AbortSignal helpers', async (t) => {
  const { read, channels, released } = documentSide(t)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const any = AbortSignal.any, timeout = AbortSignal.timeout
  const cancel = new AbortController()
  let first, second
  try {
    AbortSignal.any = AbortSignal.timeout = undefined
    first = read({ signal: cancel.signal })
    second = read()
    cancel.abort()
    t.mock.timers.tick(5999)
    assert.equal(channels.length, 2)
    assert.equal(channels[1].port1.closed, 0)
    t.mock.timers.tick(1)
  } finally {
    AbortSignal.any = any
    AbortSignal.timeout = timeout
  }
  assert.equal(await first, 'CANCELLED')
  assert.equal(await second, 'TRANSPORT')
  released()
})

test('a suppressed abort event cannot allow a cancelled page through', async (t) => {
  const { read, reply, released, channels } = documentSide(t)
  const life = new AbortController()
  life.signal.addEventListener('abort', (e) => e.stopImmediatePropagation())
  const page = read({ signal: life.signal })
  life.abort()
  reply(0, { entries: ['cancelled'] })
  assert.equal(await page, 'CANCELLED')
  const full = new AbortController()
  full.signal.addEventListener('abort', (e) => e.stopImmediatePropagation())
  const waiting = [read({ signal: full.signal }), read(), read(), read()]
  full.abort()
  const next = read()
  assert.equal(channels.length, 6)
  for (let i = 2; i < 6; i++) reply(i, { entries: [i] })
  assert.deepEqual(await next, { entries: [5] })
  assert.deepEqual(await Promise.all(waiting), [
    'CANCELLED', { entries: [2] }, { entries: [3] }, { entries: [4] },
  ])
  released()
})

test('failed send, failed cancel and invalid reply clean up the caller immediately', async (t) => {
  const { worker, read, channels, messages, released } = documentSide(t)
  const send = worker.postMessage
  const broken = () => { throw Error('port failure') }
  const Channel = globalThis.MessageChannel
  globalThis.MessageChannel = class { constructor() { broken() } }
  assert.equal(await read(), 'TRANSPORT')
  globalThis.MessageChannel = Channel
  worker.postMessage = broken
  for (let i = 0; i < 6; i++) assert.equal(await read(), 'TRANSPORT')
  worker.postMessage = send
  const a = new AbortController()
  const cancelled = read({ signal: a.signal })
  channels.at(-1).port1.postMessage = broken
  worker.postMessage = broken
  a.abort()
  assert.equal(await cancelled, 'CANCELLED')
  worker.postMessage = send
  const b = new AbortController()
  const fallback = read({ signal: b.signal })
  worker.postMessage = broken
  b.abort()
  assert.equal(await fallback, 'CANCELLED')
  assert.deepEqual(channels.at(-1).port1.replies, [{ cancel: messages.at(-1).call }])
  worker.postMessage = send
  const invalid = read()
  channels.at(-1).port1.onmessageerror()
  assert.equal(await invalid, 'INVALID_RESPONSE')
  const array = read()
  const packet = Object.assign([], { call: messages.at(-1).call, value: { entries: [] } })
  channels.at(-1).port1.onmessage({ data: packet })
  assert.equal(await array, 'INVALID_RESPONSE')
  const valid = read()
  const port = channels.at(-1).port1
  port.onmessage({ data: { call: messages.at(-1).call, value: { entries: [] } } })
  assert.deepEqual(await valid, { entries: [] })
  released()
})

function stalledReader() {
  const held = []
  const read = (input, signal) => {
    const work = Promise.withResolvers()
    held.push({ ...work, signal })
    return work.promise
  }
  return { held, read }
}

test('the Worker bounds raw concurrent input and releases a cancelled slot before a late reply', async () => {
  const { held, read } = stalledReader()
  const ports = Array.from({ length: 4 }, () => receiver())
  const active = ports.map((port, i) => serveQuery(request(i + 1), port, read))
  const extra = receiver()
  const busy = serveQuery(request(5), extra, read)
  assert.equal(held.length, 4)
  await busy
  assert.equal(extra.closed, 1)
  assert.deepEqual(extra.replies, [{ call: 5, error: 'BUSY' }])
  ports[0].onmessage({ data: { cancel: 2 } })
  assert.equal(held[0].signal.aborted, false)
  ports[0].onmessage({ data: { cancel: 1 } })
  assert.equal(held[0].signal.aborted, true)
  const next = receiver()
  const replacement = serveQuery(request(6), next, read)
  assert.equal(held.length, 5)
  await active[0]
  assert.equal(ports[0].closed, 1)
  assert.deepEqual(ports[0].replies, [])
  held[4].resolve({ entries: [6] })
  await replacement
  held[0].resolve({ entries: [1] })
  for (let i = 1; i < 4; i++) {
    assert.equal(held[i].signal.aborted, false)
    held[i].resolve({ entries: [i + 1] })
  }
  await Promise.all(active)
  assert.deepEqual(ports[0].replies, [])
  assert.deepEqual(next.replies, [{ call: 6, value: { entries: [6] } }])
  assert.deepEqual(ports.map((p) => p.closed), [1, 1, 1, 1])
})

test('a broken reply port never rejects the Worker handler or keeps a slot', async () => {
  const read = async () => ({ entries: [] })
  for (let i = 1; i <= 6; i++) {
    const port = receiver(true)
    await serveQuery(request(i), port, read)
    assert.equal(port.closed, 1)
  }
  const good = receiver()
  const degraded = receiver()
  const send = degraded.postMessage
  degraded.postMessage = function (data) {
    if (data.value) throw Error('failed to clone')
    send.call(this, data)
  }
  await serveQuery(request(7), degraded, read)
  assert.equal(degraded.closed, 1)
  assert.deepEqual(degraded.replies, [{ call: 7, error: 'TRANSPORT' }])
  await serveQuery(request(7), good, read)
  assert.deepEqual(good.replies, [{ call: 7, value: { entries: [] } }])
})

test('duplicate IDs, malformed cancels and expired callbacks cannot take a new slot', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { held, read } = stalledReader()
  const a = receiver(), duplicate = receiver(), b = receiver()
  const first = serveQuery(request(1), a, read)
  await serveQuery(request(1), duplicate, read)
  assert.deepEqual(duplicate.replies, [{ call: 1, error: 'BUSY' }])
  assert.equal(duplicate.closed, 1)
  assert.equal(held.length, 1)
  const cancel = { type: 'relay.query/1', key: 'shop', cancel: 1 }
  for (const extra of [{ key: 'feed' }, { cancel: '1' }, { call: 1 }, { actor: 'daon' }])
    await serveQuery({ ...cancel, ...extra }, undefined, read)
  t.mock.timers.tick(5999)
  assert.equal(held[0].signal.aborted, false)
  t.mock.timers.tick(1)
  await first
  assert.equal(held[0].signal.aborted, true)
  assert.deepEqual(a.replies, [{ call: 1, error: 'TRANSPORT' }])
  const replacement = serveQuery(request(1), b, read)
  held[0].resolve({ entries: ['late'] })
  await held[0].promise
  assert.equal(a.closed, 1)
  assert.equal(b.closed, 0)
  assert.deepEqual(b.replies, [])
  await serveQuery(cancel, undefined, read)
  await replacement
  assert.equal(held[1].signal.aborted, true)
  assert.equal(b.closed, 1)
  assert.deepEqual(b.replies, [])
  held[1].reject(Error('late failure'))
})

test('a 403 ends even non-cooperative Worker reads before the document reacts', async () => {
  const { held, read } = stalledReader()
  const life = new AbortController(), denials = []
  const history = historyReader({
    signal: life.signal, origin: 'http://127.0.0.1',
    core: { query: (action, input) => ({ action, input }) },
    request: (url, { signal }) => read(url, signal),
    stop(code) {
      denials.push(code)
      life.abort(code)
    },
  })
  const ports = [receiver(), receiver(true), receiver()]
  const calls = ports.map((port, i) => serveQuery(request(i + 1), port, history))
  held[2].resolve(new Response(null, { status: 403 }))
  await Promise.all(calls)
  assert.ok(held.every((h) => h.signal.aborted))
  assert.deepEqual(ports.map((p) => p.closed), [1, 1, 1])
  assert.equal(getEventListeners(life.signal, 'abort').length, 0)
  const retained = receiver()
  await serveQuery(request(4), retained, history)
  assert.equal(held.length, 3)
  for (const [port, call] of [[ports[0], 1], [ports[2], 3], [retained, 4]])
    assert.deepEqual(port.replies, [{ call, error: 'FORBIDDEN' }])
  for (const late of held.slice(0, 2)) late.resolve(new Response(null, { status: 401 }))
  await Promise.all(held.map((h) => h.promise))
  assert.deepEqual(denials, ['FORBIDDEN'])
})
