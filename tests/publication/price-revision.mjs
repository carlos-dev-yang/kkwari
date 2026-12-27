// Focused authority check. The new subtotal drops below the free-shipping
// threshold and the fee restores the old total. The old review is still stale.
import assert from 'node:assert/strict'
import { site } from '../client/support.mjs'
import { catalogue, initial, inspect, lower, selectSource } from './product.mjs'

const report = await catalogue(async (runner) => {
  const go = await site({ runner, restart: true, prepare: (dir) => selectSource(dir, 'last') })
  const origin = go.origins.seoyun
  const send = (method, route, payload) => fetch(origin + route, {
    method,
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  })
  try {
    const first = await inspect(origin, initial)
    for (const [sku, cartRevision] of [['blue', 1], ['sun', 2]]) {
      const res = await send('PUT', '/v1/cart', { reference: sku, sku, quantity: 1, cartRevision })
      assert.equal(res.status, 200)
      await res.json()
    }
    const store = async () => (await send('GET', '/v1/store')).json()
    const prices = (data) => data.products.filter((p) => p.quantity > 0).map((p) => p.unitKrw)
    const previous = await store()
    assert.deepEqual(prices(previous), [28000, 24000])
    assert.deepEqual(await inspect(origin, initial), first)
    const stale = { reference: 'reviewed', cartRevision: previous.cartRevision, dueKrw: 52000 }
    await go.stop()
    selectSource(go.dir, 'same-total')
    await go.start()
    const current = await store()
    assert.deepEqual(prices(current), [25000, 24000])
    const repriced = await inspect(origin, lower, first)
    const beforeRequest = go.db()
    const attempt = await send('POST', '/v1/orders', stale)
    const reply = await attempt.json()
    const result = { status: attempt.status, saved: go.db().Orders?.length ?? 0 }
    assert.deepEqual(result, { status: 409, saved: 0 })
    assert.deepEqual(reply, { code: 'STALE_RESOURCE' })
    const revision = [previous.cartRevision, current.cartRevision]
    assert.deepEqual(revision, [3, 4])
    assert.deepEqual(go.db(), beforeRequest)
    assert.deepEqual(await inspect(origin, lower), repriced)
    return { prices: [prices(previous), prices(current)], revision, ...result }
  } finally {
    await go.close()
  }
})
console.log(JSON.stringify({ ok: true, ...report }))
