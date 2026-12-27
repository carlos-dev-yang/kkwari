import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { engines, manifest, active, root } from '../node/cores.mjs'
import { openLab, makeCaller } from '../node/lab.mjs'
import { load } from '../node/scenarios.mjs'
import { validate } from '../node/guard.mjs'
import { toolsFor } from '../runtime/tools.mjs'

const pool = engines()
after(() => pool.close())
const fixtures = JSON.parse(readFileSync(root + 'engine/features/supply/fixture.json'))
const first = fixtures[0].data
const compare = { action: 'supply.compare', input: { itemId: 'blue', quantity: 2 } }

test('the list of offers and the public price comparison have separate schemas', () => {
  const tool = toolsFor(manifest, 'public', active).find((c) => c.name === 'supply_compare')
  const choices = tool.outputSchema.properties.supply.properties.choices
  assert.deepEqual(choices.items.required, ['totalKrw', 'vendorId'])
  assert.equal(choices.maxItems, 64)
  assert.equal(choices.items.additionalProperties, false)
  assert.doesNotMatch(JSON.stringify(tool), /deliveryKrw|inventory|unitKrw|requestSchema|replySchema/)
})

for (const target of ['native', 'wasm']) {
  test(target + ' nested malformed data never starts the scenario', () => {
    const examples = [
      [(arr) => (arr[1].inventory = '8'), '[1].inventory', 'INVALID_TYPE'],
      [(arr) => (arr[1].inventory = null), '[1].inventory', 'INVALID_TYPE'],
      [(arr) => (arr[0].extra = true), '[0].extra', 'UNKNOWN_FIELD'],
      [(arr) => delete arr[2].deliveryKrw, '[2].deliveryKrw', 'MISSING_FIELD'],
      [(arr) => arr.push(...Array(61).fill(arr[0])), '', 'OUT_OF_RANGE'],
    ]
    for (const [change, suffix, code] of examples) {
      const copy = structuredClone(fixtures)
      change(copy[0].data.offers)
      assert.throws(
        () => validate('records/supply', JSON.stringify(copy), target),
        (e) => e.code === code && e.diagnostic.path === '$[0].data.offers' + suffix,
      )
    }
    const example = load('supply/prices')
    example.expect.supply.choices[1].totalKrw = '4700'
    assert.throws(
      () => validate('scenario', JSON.stringify(example), target),
      (e) => e.code === 'INVALID_TYPE' && e.diagnostic.path === '$.expect.supply.choices[1].totalKrw',
    )
  })
  test(target + ' service and model agree on bounds, ordering and private data across edits', async () => {
    let count = 0
    let data = first
    const { session } = await openLab(pool, {
      scope: 'public',
      target,
      perform(effect) {
        count++
        assert.deepEqual(effect.input, { itemId: 'blue' })
        return { kind: 'fact', api: 1, data }
      },
    })
    try {
      const call = await makeCaller('ai', session, 'public', active)
      const result = await call(compare)
      assert.doesNotMatch(JSON.stringify(result), /inventory|unitKrw|deliveryKrw/)
      assert.deepEqual(result.supply.choices, [
        { vendorId: 'a', totalKrw: 3300 },
        { vendorId: 'b', totalKrw: 3300 },
      ])
      assert.equal((await call({ action: 'supply.resize', input: { quantity: 8 } })).supply.choices.length, 1)
      assert.equal(count, 1)
      const offer = { vendorId: 'one', unitKrw: 10000000, inventory: 1000000, deliveryKrw: 1000000 }
      data = { itemId: 'blue', offers: [offer] }
      assert.equal(
        (await call({ action: 'supply.compare', input: { itemId: 'blue', quantity: 100 } })).supply.choices[0]
          .totalKrw,
        1001000000,
      )
      data = {
        itemId: 'blue',
        offers: Array.from({ length: 64 }, (_, i) => ({ ...offer, vendorId: 'shop' + i })),
      }
      assert.equal((await call(compare)).supply.choices.length, 64)
      for (const offers of [
        [...data.offers, { ...offer, vendorId: 'last' }],
        [{ ...offer, unitKrw: 0 }],
        [{ ...offer, inventory: true }],
        [{ ...offer, extra: 4 }],
        null,
      ]) {
        data = { itemId: 'blue', offers }
        const output = await call(compare)
        assert.deepEqual(output, {
          phase: 'offersUnavailable',
          actions: ['supply.compare'],
          code: 'INVALID_RESPONSE',
        })
      }
    } finally {
      await session.close()
    }
  })
}
