// Independent raw observations, deliberately not built by the press fixture.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { active, common, engines, manifest } from '../node/cores.mjs'
import { createHost } from '../runtime/host.mjs'
import { connect } from '../runtime/client.mjs'
import { externalStore } from '../runtime/store.mjs'

const input = { copies: 101, inks: 2 }
const offer = { vendorId: 'f', inventory: 2, unitKrw: 1500, deliveryKrw: 200 }
const ticket = { reference: 'ref-1', revision: 8, ...input }
const receipt = { ...ticket, saved: true }
const market = { ...ticket, offers: [offer] }
const fact = (data) => ({ kind: 'fact', api: 1, data })
async function inspect(target, work) {
  const pool = engines()
  const queue = [],
    waits = [],
    requests = [],
    frames = []
  const host = createHost({
    core: pool.create(target),
    strictEffects: true,
    wait: async (ms) => {
      waits.push(ms)
    },
    perform: async ({ action, input }) => {
      assert.ok(queue.length > 0, 'unplanned request ' + action)
      requests.push({ action, input })
      return queue.shift()
    },
  })
  const session = await connect(host, { scope: 'review', wireId: manifest.wireId, profile: active })
  try {
    session.watch((view) => frames.push(common(view)))
    await work({ store: externalStore(session), queue, requests, frames, waits })
    assert.equal(queue.length, 0)
    return { frames, requests, waits }
  } finally {
    await session.close()
    pool.close()
  }
}

test('a malformed price, different input or duplicated vendor can never publish a payable quote', async () => {
  const wrong = [
    fact({ ...market, copies: 100 }),
    fact({ ...market, inks: 1 }),
    fact({ ...market, offers: [offer, offer] }),
    fact({ ...market, offers: [{ ...offer, inventory: '2' }] }),
    JSON.stringify(fact(market)).replace('"inventory":2', '"inventory":1,"inventory":2'),
    JSON.stringify(fact(market)).replace('"unitKrw":1500', '"unitKrw":1500.000000000000001'),
  ]
  const run = async ({ store, queue, requests }) => {
    for (const response of wrong) {
      queue.push(response)
      const result = await store.dispatch('press.estimate', input)
      assert.equal(result.phase, 'pressUnavailable')
      assert.equal(result.code, 'INVALID_RESPONSE')
      assert.deepEqual(result.actions, ['press.estimate'])
      assert.ok(!result.estimate)
    }
    assert.equal(requests.length, wrong.length)
    queue.push(fact(market))
    const valid = await store.dispatch('press.estimate', input)
    assert.equal(valid.estimate.totalKrw, 18960)
  }
  assert.deepEqual(await inspect('native', run), await inspect('wasm', run))
})

test('all receipt fields must match before publishing a save, invalid acknowledgments never repeat a write', async () => {
  const faults = [
    { reference: 'ref-2' },
    { revision: 9 },
    { copies: 100 },
    { inks: 1 },
    { saved: false },
    { saved: 'true' },
  ]
  const run = async ({ store, queue, requests, waits }) => {
    for (const fault of faults) {
      queue.push(fact(market), fact({ ...receipt, ...fault }), fact({ ...receipt, ...fault }), fact(receipt))
      const first = await store.dispatch('press.estimate', input)
      assert.equal(first.phase, 'pressReady')
      const pending = await store.dispatch('press.save')
      assert.equal(pending.phase, 'pressUnknown')
      assert.equal(pending.code, 'INVALID_RESPONSE')
      assert.deepEqual(pending.actions, ['press.status'])
      assert.ok(!pending.receiptId)
      await assert.rejects(store.dispatch('press.save'), { code: 'NOT_ALLOWED' })
      const final = await store.dispatch('press.status')
      assert.equal(final.phase, 'pressSaved')
      assert.equal(final.receiptId, 'ref-1')
      assert.deepEqual(requests.slice(-4), [
        { action: 'press.estimate', input },
        { action: 'press.save', input: ticket },
        { action: 'press.status', input: { reference: 'ref-1' } },
        { action: 'press.status', input: { reference: 'ref-1' } },
      ])
    }
    assert.deepEqual(
      waits,
      faults.map(() => 150),
    )
    assert.equal(requests.filter((r) => r.action === 'press.save').length, faults.length)
  }
  assert.deepEqual(await inspect('native', run), await inspect('wasm', run))
})
