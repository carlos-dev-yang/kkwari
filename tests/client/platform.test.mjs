// Requirements from Android 14's WebView 113. Missing optional APIs must
// not introduce a global polyfill, extra listener, retry or permission.
import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { deferred, joinSignals } from '../../runtime/operation.mjs'
import { checkDocument, checkWorker } from '../../client/startup.mjs'
import { readSession } from '../../client/session.mjs'
import { folioHttp } from '../../adapters/folio-http.mjs'
import { duplex } from '../../client/duplex.mjs'

function without(t, obj, key) {
  const previous = Object.getOwnPropertyDescriptor(obj, key)
  Object.defineProperty(obj, key, { configurable: true, value: undefined })
  t.after(() => Object.defineProperty(obj, key, previous))
}
const count = (controller) => getEventListeners(controller.signal, 'abort').length

test('independent completion and cancellation work without optional browser helpers', async (t) => {
  without(t, Promise, 'withResolvers')
  without(t, AbortSignal, 'any')
  const old = globalThis.Worker
  globalThis.Worker = class {}
  t.after(() => old ? globalThis.Worker = old : delete globalThis.Worker)
  checkDocument()
  checkWorker()
  const a = deferred(), b = deferred()
  b.reject(new Error('denied'))
  a.resolve(42)
  a.reject(new Error('ignored'))
  await assert.rejects(b.promise, /denied/)
  assert.equal(await a.promise, 42)

  const owner = new AbortController(), call = new AbortController()
  const joined = joinSignals(owner.signal, call.signal)
  assert.equal(count(owner), 1)
  const reason = Error('end')
  call.abort(reason)
  owner.abort('later')
  assert.equal(joined.signal.reason, reason)
  for (const c of [owner, call]) assert.equal(count(c), 0)
  joined.dispose()
  joined.dispose()
  const other = new AbortController()
  const late = joinSignals(other.signal, call.signal, owner.signal)
  assert.equal(late.signal.reason, reason)
  assert.equal(count(other), 0)
  assert.equal(Promise.withResolvers, undefined)
  assert.equal(AbortSignal.any, undefined)
})

test('a long-lived owner retains no listeners after successful reads, failure or cancelled body', async (t) => {
  without(t, AbortSignal, 'any')
  const owner = new AbortController()
  const config = {
    core: { decode: (_, bytes) => JSON.parse(new TextDecoder().decode(bytes)) },
    url: 'http://127.0.0.1:1', request: () => new Response('{"revision":2}'),
  }
  const read = folioHttp(config)
  const action = { action: 'market.read', input: {} }
  for (let index = 0; index < 64; index++) {
    const bytes = await readSession(config, owner.signal)
    assert.equal(bytes.length, 14)
    assert.equal((await read(action, owner.signal)).data.revision, 2)
    assert.equal(count(owner), 0)
  }
  const rejected = { ...config, request() { throw Error('broken') } }
  await assert.rejects(readSession(rejected, owner.signal), { code: 'DISCONNECTED' })
  await assert.rejects(folioHttp(rejected)(action, owner.signal), /broken/)
  await assert.rejects(duplex({
    signal: owner.signal, acquire: async () => { throw Object.assign(Error('stop'), { code: 'FORBIDDEN' }) },
    transport: 'ws',
  }), /stop/)
  assert.equal(count(owner), 0)
  const reading = deferred()
  const hold = folioHttp({ ...config, request: (_, { signal }) => new Response(new ReadableStream({
    start(stream) {
      signal.addEventListener('abort', () => stream.error(signal.reason))
      reading.resolve()
    },
  })) })
  const request = hold(action, owner.signal)
  await reading.promise
  owner.abort(Error('stopped'))
  await assert.rejects(request, /stopped/)
  assert.equal(count(owner), 0)
})

test('the order page releases both endpoint lifetimes on a legacy WebView', async (t) => {
  without(t, Promise, 'withResolvers')
  without(t, AbortSignal, 'any')
  const { orderQueries } = await import('../../client/query.mjs')
  const { historyReader, serveQuery } = await import('../../client/query-worker.mjs')
  const owner = new AbortController(), task = new AbortController()
  const read = historyReader({
    origin: 'http://127.0.0.1:1', signal: task.signal,
    request: () => new Response('{"entries":[],"remaining":0}'),
    core: {
      query: (action, input, reply) => reply?.data ?? { action, input },
      decode: (_, bytes) => JSON.parse(new TextDecoder().decode(bytes)),
    },
  })
  const worker = {
    postMessage(data, ports) {
      const [reply] = structuredClone(ports, { transfer: ports })
      void serveQuery(data, reply, read)
    },
  }
  const { orderHistory } = orderQueries(worker, owner.signal)
  for (let i = 0; i < 6; i++) {
    assert.deepEqual(await orderHistory(), { entries: [], remaining: 0 })
    assert.deepEqual([count(owner), count(task)], [0, 0])
  }
  task.abort('FORBIDDEN')
  await assert.rejects(orderHistory(), { code: 'FORBIDDEN' })
  assert.deepEqual([count(owner), count(task)], [0, 0])
})
