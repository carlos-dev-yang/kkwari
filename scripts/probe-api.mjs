// Invoke the public authoring surface in a clean disposable tree.
// No JS service or UI code is supplied by the feature author.
import assert from 'node:assert/strict'
import { disposable } from './disposable.mjs'
import { machine } from './stats.mjs'
const box = disposable()
const { kkwari, read, write } = box
const report = { machine: machine(), date: new Date(), checks: [] }
function pass(...args) {
  const r = kkwari(...args)
  assert.equal(r.status, 0, JSON.stringify(r.data.error ?? r.data.reports?.at(-1)))
  report.checks.push({ args, ms: r.ms, cases: r.data.cases, runs: r.data.runs })
  return r.data
}
try {
  const feature = 'stock'
  const dir = 'engine/features/' + feature + '/'
  report.files = pass('new', feature, '--api').created
  assert.equal(report.files.length, 6)
  assert.ok(report.files.every((path) => path.startsWith(dir) && !path.endsWith('.mjs')))
  const context = pass('context', feature, '--case', 'read')
  assert.ok(context.sources['fixture.json'])
  report.sourceBytes = context.sourceBytes
  const cold = pass('check', feature)
  assert.equal(cold.runs, 6)
  const found = pass('local', feature, 'run', 'stock.read', '{"itemId":"ink"}')
  assert.deepEqual(found.stockItem, { itemId: 'ink', available: 42 })
  const fixture = read(dir + 'fixture.json')
  const contract = read(dir + 'contract.json')
  const failures = []
  function error(file, code, path, modified) {
    const original = read(dir + file)
    assert.notEqual(modified, original)
    write(dir + file, modified)
    try {
      const r = kkwari('check', feature)
      assert.equal(r.status, 1)
      assert.equal(r.data.runs, 0)
      assert.equal(r.data.effects, 0)
      assert.equal(r.data.error.code, code, JSON.stringify(r.data.error))
      assert.equal(r.data.error.path, path)
      failures.push({ ms: r.ms, error: r.data.error })
    } finally {
      write(dir + file, original)
    }
  }
  for (const [val, code] of [
    ['"42"', 'INVALID_TYPE'],
    ['null', 'INVALID_TYPE'],
    ['1.000000000000000001', 'INVALID_TYPE'],
    ['50001', 'OUT_OF_RANGE'],
  ]) {
    error('fixture.json', code, '$[0].data.available', fixture.replace('42', val))
  }
  error(
    'fixture.json',
    'DUPLICATE_KEY',
    '$[0].data.available',
    fixture.replace('42', '42, "availa\\u0062le": 42'),
  )
  const records = JSON.parse(fixture)
  error('fixture.json', 'DUPLICATE_REQUEST', '$[1].input', JSON.stringify([...records, ...records]))
  const wrong = JSON.parse(contract)
  wrong.commands[0].reply = 'Typo'
  error('contract.json', 'INVALID_REPLY', '$.commands[0].reply', JSON.stringify(wrong))
  report.failures = failures
  assert.equal(pass('check', feature).ok, true)
  const pkg = pass('pack', feature)
  assert.equal(pkg.runs, 12)
  assert.ok(!Object.hasOwn(pkg.sizes, 'fixture.json'))
  const { pathToFileURL } = await import('node:url')
  const { readFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { open } = await import(pathToFileURL(join(box.dir, pkg.entry)))
  const module = await WebAssembly.compile(readFileSync(join(box.dir, pkg.dir, 'engine.wasm')))
  for (const data of [
    { itemId: 'ink', available: 50001 },
    { itemId: 'ink', available: true },
    { itemId: 'other', available: 42 },
    { itemId: 'ink', available: 3, extra: true },
  ]) {
    const session = await open({ scope: 'public', module, perform: () => ({ kind: 'fact', api: 1, data }) })
    const result = await session.dispatch('stock.read', { itemId: 'ink' })
    assert.equal(result.code, 'INVALID_RESPONSE')
    assert.equal(result.stockItem, undefined)
    await session.close()
  }
  report.invalidReplies = 4
  assert.equal(pass('check').ok, true)
  report.ok = true
  console.log(JSON.stringify(report, null, 2))
} finally {
  box.close()
}
