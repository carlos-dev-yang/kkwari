// Verify archived observations in addition to the 24 standard reports.
// A fresh local benchmark must not silently inherit these older timings.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { root } from '../../node/paths.mjs'
import stock from './stock.json' with { type: 'json' }

const hash = (value) => createHash('sha256').update(value).digest('hex')

export function observations(index) {
  const archive = (key) => JSON.parse(readFileSync(root + 'evidence/controller-' + key + '.json'))
  const extra = archive('supplement')
  assert.equal(index.source, extra.source)
  for (const key of ['pair', 'http', 'stock']) assert.ok(extra.sha256['evidence/controller-' + key + '.json'])
  assert.equal(Object.keys(extra.sha256).filter((path) => path.endsWith('.png')).length, 10)
  for (const [path, digest] of Object.entries(extra.sha256)) {
    assert.match(path, /^(?:docs\/(?:screens\/controller|policy)|evidence)\/[A-Za-z0-9-]+\.(?:mjs|json|png)$/)
    assert.equal(hash(readFileSync(root + path)), digest, path)
  }
  for (const name of ['controller-check', 'http-check']) {
    execFileSync(process.execPath, [root + 'docs/policy/' + name + '.mjs', '--check'])
  }
  const controllerPair = archive('pair'),
    controllerHttp = archive('http'),
    stockPolicy = archive('stock')
  assert.equal(stockPolicy.ok, true)
  assert.equal(stockPolicy.version, stock.version)
  assert.equal(stockPolicy.requirements, hash(JSON.stringify(stock)))
  assert.equal(stockPolicy.independentCases, stock.normal.length + stock.errors.length)
  assert.equal(stockPolicy.packageRuns, (stockPolicy.independentCases + 2) * 6)
  assert.deepEqual(stockPolicy.independent.diff, {
    path: '$.expect.stockItem.available',
    expected: 1,
    actual: 0,
  })
  assert.equal(stockPolicy.invalid.effects, 0)
  return { controllerHttp, controllerPair, stockPolicy }
}
