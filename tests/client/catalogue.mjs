// Both tests start independent instances of the release backend. Keep the
// expectations at this boundary independent from the publication fixtures.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { root } from '../../node/paths.mjs'

function check(name) {
  const output = execFileSync(process.execPath, ['tests/publication/' + name + '.mjs'], {
    cwd: root, timeout: 120000, encoding: 'utf8',
  })
  const data = JSON.parse(output)
  assert.equal(data.ok, true)
  return data
}

const document = check('product')
assert.equal(document.sku, 'blue')
assert.equal(document.unitKrw, 28000)
assert.equal(document.inStock, true)
assert.deepEqual(document.changes.map((c) => [c.unitKrw, c.inStock]), [
  [28000, true], [32000, true], [32000, false],
])
assert.equal(new Set(document.changes.map((c) => c.revision)).size, 3)
assert.deepEqual(document.statuses, {
  gone: 410, 'bad-price': 503, 'bad-stock': 503, unapproved: 503, reclassified: 503,
})
const review = check('price-revision')
assert.deepEqual(review, {
  ok: true, prices: [[28000, 24000], [25000, 24000]], revision: [3, 4], status: 409, saved: 0,
})
console.log(JSON.stringify({ ok: true, document, review }))
