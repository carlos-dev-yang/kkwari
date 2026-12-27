// A requirements-first change in a fresh project. No source or acceptance
// material in the working checkout is written by this experiment.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import rules from './stock.json' with { type: 'json' }
import { disposable } from '../../scripts/disposable.mjs'
import { machine } from '../../scripts/stats.mjs'

const action = 'stock.read'
const base = 'engine/features/stock/'
const box = disposable()
const { kkwari, read, write } = box
const events = []
const report = { date: new Date(), machine: machine(), unit: 'ms', events }
const sha = (text) => createHash('sha256').update(text).digest('hex')
report.requirements = sha(JSON.stringify(rules))
function run(stage, status, ...args) {
  const { data, ms, status: actual } = kkwari(...args)
  assert.equal(actual, status, stage + ' ' + JSON.stringify(data.error ?? data.reports?.at(-1)))
  assert.equal(data.ok, status === 0)
  events.push({ stage, args, ms, cases: data.cases, runs: data.runs, rebuilt: data.rebuilt })
  return data
}
function replaceOnce(input, from, to) {
  assert.equal(input.split(from).length, 2, 'Unexpected scaffold at ' + from)
  return input.replace(from, to)
}
const check = ['check', 'stock']
const full = [...check, '--against', 'independent']
const expected = new Map()
function example(name, itemId, stockItem, failure) {
  const input = { itemId }
  const step = { action, input }
  if (failure) step.faults = failure.faults
  const outcome = failure ? { code: failure.expected } : { stockItem }
  const expect = {
    phases: ['blank', 'reading', failure ? 'unavailable' : 'ready'],
    effects: [action],
    requests: [{ action, input, afterMs: 0 }],
    actions: [action],
    ...outcome,
  }
  const file = 'independent/' + name + '.json'
  const text = JSON.stringify({ name, scope: 'public', steps: [step], expect })
  write(file, text)
  expected.set(file, sha(text))
}

try {
  const created = run('new', 0, 'new', 'stock', '--api').created
  assert.equal(created.length, 6)
  assert.ok(created.includes(base + 'views.json'))
  const context = run('context', 0, 'context', 'stock', '--case', 'read')
  report.sourceBytes = context.sourceBytes
  assert.equal(run('initial', 0, ...check).runs, 6)
  const original = Object.fromEntries(created.map((file) => [file, read(file)]))
  mkdirSync(join(box.dir, 'independent'))
  const records = rules.normal.map(({ itemId, backend, expected: available }) => {
    example(itemId, itemId, { itemId, available })
    return { action, input: { itemId }, data: { itemId, available: backend } }
  })
  for (const error of rules.errors) example(error.name, 'ink', undefined, error)
  const fixture = base + 'fixture.json'
  const { itemId, available, code, path } = rules.invalid
  write(fixture, JSON.stringify([{ action, input: { itemId }, data: { itemId, available } }]))
  const invalid = run('wrongType', 1, ...check)
  assert.equal(invalid.runs, 0)
  assert.equal(invalid.effects, 0)
  assert.equal(invalid.error.code, code)
  assert.equal(invalid.error.path, path)
  report.invalid = { code, path, effects: invalid.effects }
  write(fixture, JSON.stringify(records))
  const readCase = base + 'cases/read.json'
  const ink = rules.normal.find((row) => row.itemId === 'ink')
  write(readCase, replaceOnce(original[readCase], '"available":42', '"available":' + ink.expected))
  const before = run('oldRule', 1, ...check).reports.at(-1)
  assert.deepEqual(before.diff, { path: '$.expect.stockItem.available', expected: 39, actual: 42 })
  report.oldRule = { file: before.file, diff: before.diff }

  // Same wire shape, changed public meaning. Make that change discoverable.
  const schema = base + 'contract.json'
  const versioned = replaceOnce(original[schema], '"version": 1', '"version": ' + rules.version)
  write(schema, replaceOnce(versioned, 'Read the availability of one item.', rules.description))
  const source = base + 'mod.rs'
  const setRule = (expression) =>
    write(
      source,
      replaceOnce(
        original[source],
        'self.item = Some(row);',
        'self.item = Some(Item {\n                    available: ' +
          expression +
          ',\n                    ..row\n                });',
      ),
    )
  setRule('if row.available <= 4 { 0 } else { row.available - 3 }')
  assert.equal(run('badRuleLocal', 0, ...check).runs, 6)
  const miss = run('badRuleIndependent', 1, ...full).reports.at(-1)
  assert.equal(miss.file, 'external/four.json')
  assert.deepEqual(miss.diff, { path: '$.expect.stockItem.available', expected: 1, actual: 0 })
  report.independent = { file: miss.file, diff: miss.diff }

  setRule('row.available.saturating_sub(3)')
  const passed = run('fixed', 0, ...full)
  assert.equal(passed.cases, 2 + expected.size)
  assert.equal(passed.runs, passed.cases * 3)
  assert.equal(run('unchanged', 0, ...full).runs, passed.runs)
  const destination = join(box.dir, 'tests/acceptance/stock')
  assert.equal(existsSync(destination), false)
  cpSync(join(box.dir, 'independent'), destination, { recursive: true, errorOnExist: true, force: false })
  const pkg = run('package', 0, 'pack', 'stock')
  assert.equal(pkg.version, rules.version)
  assert.equal(pkg.runs, passed.cases * 6)
  for (const [name, hash] of expected) {
    assert.equal(sha(read(name)), hash)
    assert.equal(sha(read(name.replace('independent/', 'tests/acceptance/stock/'))), hash)
  }
  report.version = pkg.version
  report.changed = created.filter((file) => read(file) !== original[file])
  report.independentCases = expected.size
  report.packageRuns = pkg.runs
  report.ok = true
  console.log(JSON.stringify(report, null, 2))
} finally {
  box.close()
}
