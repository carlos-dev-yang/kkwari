// Spawned by the installed consumer after building meter + stock. Exercise
// the installed verifier itself so we can inject a fault *only* during replay.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

const project = process.cwd()
const installed = (name) => import(pathToFileURL(resolve('node_modules/kkwari', name + '.mjs')))
const { bindProject } = await installed('node/locations')
const { cargoInputs, compile } = await installed('packages/kkwari/cargo')
const inputs = cargoInputs(project, { wasm: true })
bindProject(project, compile(project, { inputs }).binary)
const { engines } = await installed('node/cores')
const { validate } = await installed('node/guard')
const { load, verify } = await installed('node/scenarios')
const { compare } = await installed('node/replay')
const { checkProjection } = await installed('node/views')
const { viewDifference } = await installed('node/view-cases')
const wasmModule = new WebAssembly.Module(readFileSync('dist/kkwari/engine.wasm'))

const targets = ['native', 'wasm']

test('each target detects a divergent frame and rejects an unknown trace format before startup', async t => {
  const pool = engines({ wasmModule })
  t.after(() => pool.close())
  const { trace, report } = await verify(pool, load('meter/add'), targets)
  assert.equal(report.ok, true)
  assert.equal(report.runs, 2)
  assert.equal(trace.format, 'kkwari.trace/1')
  const changed = structuredClone(trace)
  changed.frames.at(-1).view.phase = 'unexpected'
  const replay = await compare(pool, changed, targets)
  assert.equal(replay.ok, false)
  assert.deepEqual(replay.results.map(({ target, diff }) => [target, diff.path]), [
    ['native', '$.frames[' + (trace.frames.length - 1) + '].view.phase'],
    ['wasm', '$.frames[' + (trace.frames.length - 1) + '].view.phase'],
  ])
  const unopened = { create: () => assert.fail('unexpected engine startup') }
  await assert.rejects(compare(unopened, { ...trace, format: 'kkwari.trace/99' }), { code: 'INVALID_TRACE' })
})

test('a rejected prefix cannot choose the owner for subsequent accepted commands', async t => {
  const pool = engines({ wasmModule })
  t.after(() => pool.close())
  for (const scenario of [
    { name: 'no permitted opener', scope: 'public',
      steps: [{ action: 'meter.clear', reject: 'NOT_ALLOWED' }],
      expect: { phases: ['blank', 'blank'], effects: [] } },
    { name: 'different first command', scope: 'review',
      steps: [
        { action: 'meter.clear', reject: 'NOT_ALLOWED' },
        { action: 'stock.read', input: { itemId: 'ink' } },
      ],
      expect: { phases: ['blank', 'blank', 'reading', 'ready'], effects: ['stock.read'] } },
  ]) {
    const { trace, report } = await verify(pool, scenario, targets)
    assert.equal(report.ok, true, JSON.stringify(report))
    assert.equal(await checkProjection(pool, scenario, trace, targets), undefined)
  }
})

test('a bound-only failure after the first view is attributed to the original step and target', async t => {
  const pool = engines({ wasmModule })
  t.after(() => pool.close())
  const scenario = load('meter/add')
  const { trace, report } = await verify(pool, scenario, targets)
  assert.equal(report.ok, true)
  const broken = {
    create(target) {
      const core = pool.create(target)
      if (target === 'native') return core
      let commands = 0
      return {
        ...core,
        exchange(event) {
          if (event.type === 'dispatch' && ++commands === 2) return { error: 'INVALID_OUTPUT' }
          return core.exchange(event)
        },
      }
    },
  }
  assert.deepEqual(await checkProjection(broken, scenario, trace, targets), {
    code: 'PROJECTION_MISMATCH', target: 'wasm', path: '$.steps[1].action',
    expected: 'accepted', actual: 'INVALID_OUTPUT',
  })
})

const works = { name: 'works', fields: ['sku', 'title'] }
const audience = { fields: ['works'], groups: [works], actions: [] }
const voter = { ...audience, groups: [{ name: 'works', fields: ['sku', 'title', 'canCast'] }] }
const item = { sku: 'blue', title: 'Blue' }
function frame(fields, items) {
  return {
    columns: [{ name: 'works', unit: 'rows', columns: fields.map((name) => ({ name })) }],
    rows: [{ works: items }],
    actions: [],
  }
}

test('group metadata is exact for every role, including a list with no items', () => {
  const empty = frame(['sku', 'title'], [])
  assert.equal(viewDifference(audience, empty, '$[0]'), null)
  assert.deepEqual(viewDifference(voter, empty, '$[1]'), {
    path: '$[1].groups.works[].canCast', expected: 'canCast', actual: '<missing>',
  })
  const leaked = frame(['sku', 'title', 'canCast'], [])
  assert.equal(viewDifference(audience, leaked, '$[0]').path, '$[0].groups.works[].canCast')
  assert.ok(viewDifference(audience, frame(['title', 'sku'], []), '$[0]'))
  assert.ok(viewDifference({ ...audience, groups: [] }, empty, '$[0]'))
  // Omitting groups checks only the top-level row.
  assert.equal(viewDifference({ fields: ['works'], actions: [] }, empty, '$[0]'), null)
})

test('every item must respect the grant, even when column metadata is correct', () => {
  const extra = frame(['sku', 'title'], [item, { ...item, canCast: false }])
  const missing = frame(['sku', 'title', 'canCast'], [{ ...item, canCast: false }, item])
  assert.equal(viewDifference(audience, extra, '$[0]').path, '$[0].rows[0].works[1].canCast')
  assert.equal(viewDifference(voter, missing, '$[1]').path, '$[1].rows[0].works[1].canCast')
  assert.ok(viewDifference(audience, frame(['sku', 'title'], {}), '$[0]'))
  assert.ok(viewDifference(audience, frame(['sku', 'title'], [item, null]), '$[0]'))
})

test('optional cells may be absent per item, never from column metadata', () => {
  const fields = ['sku', 'title', 'tag']
  const expected = { ...audience, groups: [{ name: 'works', fields, optional: ['tag'] }] }
  const items = [item, { ...item, tag: 'new' }]
  const shown = frame(fields, items)
  assert.equal(viewDifference(expected, shown, '$[0]'), null)
  assert.ok(viewDifference(expected, frame(['sku', 'title'], [item]), '$[0]'))
  const flat = { columns: shown.columns[0].columns, rows: items, actions: [] }
  assert.equal(viewDifference({ fields, optional: ['tag'], actions: [] }, flat, '$[0]'), null)
  assert.ok(viewDifference({ fields, actions: [] }, flat, '$[0]'))
})

test('Rust checks the expectation itself before replay, independent of current projection names', () => {
  const base = { ...audience, case: 'sample', step: 1, scope: 'public', grants: [] }
  const read = (row) => validate('view.cases/meter', JSON.stringify([{ ...base, ...row }]))
  assert.deepEqual(read({}), [base])
  assert.deepEqual(read({ groups: [{ ...works, optional: ['title'] }] })[0].groups[0].optional, ['title'])
  for (const [row, at] of [
    [{ optional: ['missing'] }, 'optional[0]'],
    [{ optional: ['works'] }, 'groups[0].name'],
    [{ groups: [{ ...works, fields: [] }] }, 'groups[0].fields'],
    [{ groups: [{ ...works, name: 'missing' }] }, 'groups[0].name'],
    [{ groups: [works, { ...works, fields: ['title'] }] }, 'groups[1].name'],
    [{ groups: [{ ...works, fields: ['sku', 'sku'] }] }, 'groups[0].fields[1]'],
    [{ groups: [{ ...works, optional: ['canCast'] }] }, 'groups[0].optional[0]'],
    [{ groups: [{ ...works, optional: ['sku', 'sku'] }] }, 'groups[0].optional[1]'],
  ])
    assert.throws(() => read(row), (err) => err.diagnostic.path === '$[0].' + at)
})
