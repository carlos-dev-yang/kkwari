// Test only the UI boundary. The port peer supplies a projected page based on
// market/cases/history.json. The Wasm and Go checks live in history-query.mjs.
import assert from 'node:assert/strict'
import test from 'node:test'
import { connectTab, openApp } from '../../client/browser.mjs'
import { readers, taskReader } from '../../client/readers.mts'
import { remoteChannel } from '../../runtime/controller.mjs'
import { showOrders } from './query-screen.mjs'

const page = {
  remaining: 1,
  entries: [{
    orderNumber: 'F000003', placedAt: 200, items: '블루 가든 × 1',
    stage: 'cancelled', quantity: 1, amountKrw: 31000,
  }],
}
const view = {
  protocol: 'relay.view/1', lang: 'ko', revision: 'a.1', busy: false, columns: [],
  rows: [{ totalKrw: 31000, shippingKrw: 3000 }],
  actions: [{ action: 'market.review', access: 'local', inputSchema: { required: [] } }],
}

test('only a bound shop forwards the same query without consuming an offer or publishing a frame', async (t) => {
  const calls = []
  const worker = {
    postMessage(packet, [port]) {
      t.after(() => port.close())
      if (!packet.type) {
        port.onmessage = ({ data }) => { if (data) assert.fail('a query entered the mutation stream') }
        port.postMessage(JSON.stringify({
          protocol: 'relay.stream/2', id: packet.key, seq: 1, kind: 'view',
          view: packet.key === 'shop' ? view : { ...view, rows: [], actions: [] },
        }))
        return
      }
      assert.equal(packet.type, 'relay.query/1')
      assert.equal(packet.key, 'shop')
      calls.push(packet.input)
      port.postMessage(calls.length === 1
        ? { call: packet.call, value: page }
        : { call: packet.call, error: 'TRANSPORT' })
    },
    terminate() {},
  }
  const tab = connectTab(worker)
  t.after(tab.close)
  worker.onmessage({ data: { type: 'ready', identity: {} } })
  const owner = await tab.open({ base: '/shop', transport: 'ws' })
  const solo = taskReader(owner.controller, 'shop')
  assert.equal(typeof solo.query?.orderHistory, 'function')
  assert.equal(solo.query, owner.controller.query)
  const app = await openApp({
    shop: () => owner,
    live: (signal) => tab.open({ base: '/live', transport: 'sse', signal }),
  })
  t.after(app.close)
  const { shop, live } = readers(app.controller)
  assert.equal(shop.query, solo.query)
  assert.equal(shop.query.orderHistory, app.controller.query.orderHistory)
  assert.ok(!('query' in live))
  const before = shop.view.getSnapshot()
  assert.deepEqual(Object.keys(before.mutate), ['review'])
  assert.ok(!('query' in before))
  let notices = 0
  const stop = app.controller.subscribe(() => notices++)
  t.after(stop)
  assert.deepEqual(calls, [])
  const draws = []
  const render = (...args) => draws.push(args)
  const life = new AbortController()
  await showOrders(shop.query, life.signal, render)
  assert.deepEqual(draws, [[['F000003 · 취소 완료'], 1, undefined]])
  await assert.rejects(showOrders(app.controller.query, life.signal, render), { code: 'TRANSPORT' })
  life.abort()
  await assert.rejects(showOrders(solo.query, life.signal, render), { code: 'CANCELLED' })
  assert.equal(draws.length, 1)
  assert.deepEqual(calls, [{ cursor: 'first' }, { cursor: 'first' }])
  assert.equal(shop.view.getSnapshot(), before)
  assert.equal(notices, 0)
  await app.close()
  await assert.rejects(shop.query.orderHistory(), { code: 'CLOSED' })
})

test('a generic owner named shop never acquires query by composition', async () => {
  // A stray descriptor cannot turn a query into an actionable button.
  const stray = { action: 'market.history', access: 'read' }
  const { controller, end } = remoteChannel({ ...view, actions: [stray] }, assert.fail)
  const app = await openApp({ shop: () => ({ controller, close: end }) })
  try {
    assert.ok(!('query' in app.controller))
    const { shop } = readers(app.controller)
    assert.ok(!('query' in shop))
    assert.deepEqual(Object.keys(shop.view.getSnapshot().mutate), [])
    assert.ok(!('query' in taskReader(controller, 'shop')))
    const unrelated = { ...controller, query: { search: assert.fail } }
    assert.ok(!('query' in taskReader(unrelated, 'shop')))
  } finally {
    await app.close()
  }
})
