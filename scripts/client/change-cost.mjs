// The independent oracle is tests/client/change-cost.ko.md. This sandbox never
// updates the checkout, including the generated declarations or test inputs.
import assert from 'node:assert/strict'
import { disposable } from '../disposable.mjs'
import { baseline, catalogueProbe, startCost } from './cost-run.mjs'

const finish = startCost('change')
const lab = disposable()
const author = catalogueProbe(lab)
const module = 'engine/features/market/'
const rules = module + 'mod.rs'
const contract = module + 'contract.json'
const projection = module + 'views.json'
const appProbe = 'tests/client/headless.mjs'
const field = 'freeShippingGapKrw'
const base = JSON.parse(lab.read(contract)).version
const files = {}
const checks = []
let phase = 'baseline'
function edit(path, category, before, after) {
  const src = lab.read(path)
  assert.equal(src.split(before).length, 2, path + ' needs a unique anchor for ' + before)
  const changed = src.replace(before, () => after)
  lab.write(path, changed)
  const entry = (files[phase] ??= {})
  const size = Buffer.byteLength(src)
  entry[path] ??= { category, before: size }
  assert.equal(entry[path].category, category)
  entry[path].after = Buffer.byteLength(changed)
}
const run = (tag, command, args, status = 0) => {
  const r = tag === 'describe' || tag === 'regenerate-types' ? author(command, args) : lab.run(command, args)
  const result = { phase, tag, ms: r.ms, status: r.status }
  if (r.trace) result.trace = r.trace
  checks.push(result)
  console.error(phase, tag, r.ms, 'ms')
  assert.equal(r.status, status, r.stderr.slice(-900) + r.stdout.slice(-550))
  return { ...r, result }
}
function native(name, expected, actual) {
  const args = ['check', 'market', ...(name ? ['--case', name] : []), '--json']
  const bad = expected !== undefined
  const { stdout, result } = run(name || 'all-market', './kkwari', args, bad ? 1 : 0)
  const r = JSON.parse(stdout)
  assert.equal(r.ok, !bad)
  assert.equal(r.cases, name ? 1 : 10)
  assert.equal(r.runs, r.cases * 3)
  Object.assign(result, { cases: r.cases, rebuilt: r.rebuilt, runs: r.runs })
  if (bad) {
    const item = r.reports.find((v) => !v.ok)
    const diff = item?.diff ?? item?.mismatches?.[0]?.diff
    assert.ok(diff && !r.error, stdout.slice(-1300))
    assert.deepEqual(diff, { path: '$.expect.storefront.freeShippingGapKrw', expected, actual })
    result.diff = diff
  }
}
function ui(key) {
  const { stdout, result } = run('describe', './kkwari', ['ui', 'shop', key])
  const data = JSON.parse(stdout)
  assert.equal(data.ok, true)
  assert.equal(data.fields[0].name, key)
  result.field = key
  result.version = data.version
  result.bytes = Buffer.byteLength(stdout)
  return data
}
function validateConsumer() {
  const { example, fields, version } = ui(field)
  assert.equal(fields[0].grant, 'customer')
  assert.equal(fields[0].type.type, 'integer')
  assert.equal(version, base + 1)
  const path = 'client-field-example.mjs'
  lab.write(path, example)
  const { stdout, result } = run('type-consumer', './kkwari', ['ui', '--check', path])
  assert.equal(JSON.parse(stdout).errors, 0)
  result.example = example
  result.bytes = Buffer.byteLength(example)
  const check = run('three-consumers', './kkwari', ['view', 'market', '--check', '--json'])
  const proof = JSON.parse(check.stdout)
  assert.ok(proof.ok && proof.cases === 10 && proof.viewChecks === 9)
  check.result.views = proof.viewChecks
}
function bundle() {
  const { result, stdout } = run('build', 'npm', ['run', '--silent', 'build'])
  const b = JSON.parse(stdout)
  assert.equal(b.ok, true)
  result.compiled = b.compiled
  result.rebuilt = b.modules.filter((m) => m.rebuilt).map((m) => m.id)
  const { stdout: trial, result: test } = run('wasm-go', process.execPath, [appProbe])
  const proof = JSON.parse(trial)
  assert.equal(proof.ok, true)
  assert.deepEqual(proof.localIO, { http: 0, ws: 0 })
  assert.equal(proof.order, 56000)
  Object.assign(test, { proof })
  return b.modules
}
function expectChange() {
  // Explicit expectations, not derived from totals or the implementation.
  for (const [name, amount] of [
    ['free', 0],
    ['read', 22000],
    ['reject', 22000],
    ['order', 50000],
  ]) {
    edit(
      module + 'cases/' + name + '.json',
      'case',
      '"freeShippingFromKrw": 50000,',
      '"freeShippingFromKrw": 50000,\n      "freeShippingGapKrw": ' + amount + ',',
    )
  }
  edit(
    projection,
    'projection test',
    '"freeShippingFromKrw",',
    '"freeShippingFromKrw",\n      "freeShippingGapKrw",',
  )
  for (const [anchor, check] of [
    ['const market = cores.find', 'assert.equal(row(shop).freeShippingGapKrw, 50000)'],
    ['const stop = c.select', 'assert.equal(row(shop).freeShippingGapKrw, 22000)'],
    ['assert.equal(c.isCurrent(reviewing), false)', 'assert.equal(row(shop).freeShippingGapKrw, 0)'],
    ['assert.equal(server.db().Orders.length, 1)', 'assert.equal(ordered.rows[0].freeShippingGapKrw, 50000)'],
  ])
    edit(appProbe, 'integration test', anchor, check + '\n  ' + anchor)
}
function addField() {
  edit(contract, 'contract', '"version": ' + base, '"version": ' + (base + 1))
  edit(
    contract,
    'contract',
    '"baseShippingKrw":[0,1000000]',
    '"freeShippingGapKrw":[0,1000000000],"baseShippingKrw":[0,1000000]',
  )
  const anchor = '{"path":"storefront.baseShippingKrw"'
  edit(
    contract,
    'contract',
    anchor,
    '{"path":"storefront.freeShippingGapKrw","grant":"customer","unit":"KRW","ko":"무료 배송까지","en":"Remaining (KRW)"},\n      ' +
      anchor,
  )
  const target = 'base_shipping_krw: self.delivery.fee_krw,'
  edit(
    rules,
    'business',
    target,
    'free_shipping_gap_krw: self.delivery.free_from_krw.saturating_sub(self.total()),\n            ' + target,
  )
}
function compare(modules, before) {
  const hashes = (entries) => new Map(entries.map((m) => [m.id, m.hash]))
  assert.deepEqual(
    [...hashes(modules)].filter(([id, hash]) => hashes(before).get(id) !== hash).map(([id]) => id),
    ['market'],
  )
}
try {
  const original = bundle()
  const product = baseline(lab.dir)
  native()
  const context = run('feature-context', './kkwari', ['context', 'market', '--case', 'read'])
  context.result.bytes = Buffer.byteLength(context.stdout)
  assert.equal(ui('totalKrw').version, base)
  phase = 'field'
  expectChange()
  addField()
  const stale = run('stale-types', process.execPath, ['scripts/client/types.mjs', '--check'], 1)
  assert.match(stale.stderr, /Stale client\/contracts.mts/)
  native('read', 22000, 19000)
  const corrected = 'self.delivery.free_from_krw.saturating_sub(self.subtotal())'
  edit(rules, 'business', 'self.delivery.free_from_krw.saturating_sub(self.total())', corrected)
  native('read')
  native()
  const types = 'client/contracts.mts'
  const size = () => Buffer.byteLength(lab.read(types))
  const before = size()
  run('regenerate-types', process.execPath, ['scripts/client/types.mjs', '--write'])
  files[phase][types] = { category: 'generated', before, after: size() }
  validateConsumer()
  const added = bundle()
  compare(added, original)
  phase = 'policy'
  edit(module + 'cases/order.json', 'case', '"freeShippingGapKrw": 50000', '"freeShippingGapKrw": 0')
  for (const row of ['row(shop)', 'ordered.rows[0]']) {
    edit(appProbe, 'integration test', row + '.freeShippingGapKrw, 50000', row + '.freeShippingGapKrw, 0')
  }
  native('order', 0, 50000)
  edit(rules, 'business', corrected, 'if self.units() == 0 { 0 } else { ' + corrected + ' }')
  native('order')
  native()
  validateConsumer()
  compare(bundle(), added)
  console.log(
    JSON.stringify(finish({ product, version: [base, base + 1], field, files, checks })),
  )
} finally {
  lab.close()
}
