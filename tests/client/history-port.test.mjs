import { test } from 'node:test'
import assert from 'node:assert/strict'
import { orderQueries, withQuery, openApp } from '../../client/query.mjs'
import { serveQuery } from '../../client/query-worker.mjs'
import { remoteChannel } from '../../runtime/controller.mjs'

function client(read) {
  const life = new AbortController()
  const sent = []
  const cancelled = []
  const worker = {
    postMessage(data, ports) {
      const packet = structuredClone({ data, ports }, { transfer: ports })
      if (packet.data.cancel) cancelled.push(packet.data.cancel)
      else sent.push(packet.data)
      void serveQuery(packet.data, packet.ports[0], read)
    },
  }
  return { ...orderQueries(worker, life.signal), life, sent, cancelled }
}

test('order queries keep one port per caller and ignore cancelled late replies', async () => {
  const held = Promise.withResolvers()
  const aborted = Promise.withResolvers()
  const { orderHistory, sent, life, cancelled } = client(async (input, signal) => {
    if (input.cursor === 'blocked') {
      signal.addEventListener('abort', () => aborted.resolve(), { once: true })
      await held.promise
    }
    return { entries: [{ orderNumber: input.cursor }] }
  })
  const cancel = new AbortController()
  const request = { cursor: 'blocked' }
  const a = orderHistory(request, { signal: cancel.signal })
  request.cursor = 'new'
  const b = orderHistory({ cursor: 'second' })
  const page = await b
  assert.equal(page.entries[0].orderNumber, 'second')
  assert.ok(Object.isFrozen(page.entries[0]))
  assert.deepEqual(sent.map((m) => m.input.cursor), ['blocked', 'second'])
  assert.notEqual(sent[0].call, sent[1].call)
  cancel.abort()
  await assert.rejects(a, { code: 'CANCELLED' })
  await aborted.promise
  assert.deepEqual(cancelled, [sent[0].call])
  held.resolve()
  await assert.rejects(orderHistory(undefined, { signal: cancel.signal }), { code: 'CANCELLED' })
  assert.equal(sent.length, 2)
  assert.equal((await orderHistory()).entries[0].orderNumber, 'first')
  life.abort()
})

test('owner shutdown drops pending and new requests independently of the renderer', async () => {
  const held = Promise.withResolvers()
  const { orderHistory, sent, life } = client(async () => held.promise)
  const pending = orderHistory()
  life.abort('FORBIDDEN')
  held.resolve({ entries: [{ orderNumber: 'revoked' }] })
  await assert.rejects(pending, { code: 'FORBIDDEN' })
  await assert.rejects(orderHistory(), { code: 'FORBIDDEN' })
  assert.equal(sent.length, 1)
})

test('a mismatched query call is never a command completion or another caller’s page', async () => {
  const worker = {
    postMessage({ call }, [port]) {
      port.postMessage({ call: call + 1, value: { entries: [] } })
      port.close()
    },
  }
  const query = orderQueries(worker, new AbortController().signal)
  await assert.rejects(query.orderHistory(), { code: 'INVALID_RESPONSE' })
  await assert.rejects(query.orderHistory({ cursor: undefined }), { code: 'INVALID_INPUT' })
})

test('a caller cannot choose an actor, command, transport or a different task', async () => {
  const base = { type: 'relay.query/1', key: 'shop', input: { cursor: 'first' }, call: 1 }
  let reads = 0
  async function denied(packet, read, error) {
    const { port1, port2 } = new MessageChannel()
    const reply = new Promise((resolve) => {
      port1.onmessage = ({ data }) => resolve(data)
    })
    await serveQuery(packet, port2, read)
    assert.deepEqual(await reply, { call: packet.call, error })
    port1.close()
  }
  for (const extra of [
    { key: 'feed' }, { actor: 'daon' }, { action: 'market.order' },
    { transport: 'ws' }, { type: 'relay.link/1' }, { call: 0 }, { call: 1.5 },
  ]) await denied({ ...base, ...extra }, () => reads++, 'INVALID_INPUT')
  await denied(Object.assign([], base), () => reads++, 'INVALID_INPUT')
  await denied(base, undefined, 'NOT_ALLOWED')
  assert.equal(reads, 0)
})

test('a room keeps the same query capability without creating a view notification', async () => {
  const c = remoteChannel({ actions: [], revision: 'a.1', busy: false }, () => assert.fail())
  const { orderHistory, life } = client(async () => ({ entries: [] }))
  const query = Object.freeze({ orderHistory })
  const instance = withQuery({ controller: c.controller, close: () => life.abort() }, query)
  const room = await openApp({ shop: async () => instance })
  const before = room.controller.getSnapshot()
  const stop = room.controller.subscribe(() => assert.fail('unexpected view change'))
  assert.equal(room.controller.query, query)
  assert.deepEqual(await room.controller.query.orderHistory(), { entries: [] })
  assert.equal(room.controller.getSnapshot(), before)
  stop()
  await room.close()
  await assert.rejects(query.orderHistory(), { code: 'CLOSED' })
})
