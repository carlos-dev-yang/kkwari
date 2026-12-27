// A complete authoring exercise in a clean, disposable checkout. The test
// table is written from the requirement before editing the declaration.
import assert from 'node:assert/strict'
import { disposable } from './disposable.mjs'
import { probeProjection } from './probe-projection.mjs'
import { machine, distribution } from './stats.mjs'
const copy = disposable()
const { read, write, kkwari, run } = copy
const report = { machine: machine(), date: new Date(), unit: 'ms', steps: [] }
function pass(...args) {
  const r = kkwari(...args)
  assert.equal(r.status, 0, JSON.stringify(r.data.error ?? r.data))
  report.steps.push({
    args,
    ms: r.ms,
    ...(r.data.viewChecks === undefined ? {} : { viewChecks: r.data.viewChecks }),
  })
  return r
}
try {
  const full = pass('context', 'press', '--case', 'read')
  const source = pass('context', 'press', '--view', '--case', 'read')
  assert.equal(source.data.validated, false)
  assert.equal(source.data.sources['tests/controller/press.json'], read('tests/controller/press.json'))
  const small = pass('view', 'press', '--describe', '--case', 'read')
  report.context = {
    module: 'press',
    case: 'read',
    rawBytes: Buffer.byteLength(JSON.stringify(source.data) + '\n'),
    fullBytes: Buffer.byteLength(JSON.stringify(full.data) + '\n'),
    viewBytes: Buffer.byteLength(JSON.stringify(small.data) + '\n'),
  }
  assert.ok(report.context.viewBytes < report.context.fullBytes)
  const added = pass('new', 'stock', '--api').data
  const dir = 'engine/features/stock/'
  assert.ok(added.created.every((f) => f.startsWith(dir)))
  const initial = Object.fromEntries(added.created.map((f) => [f, read(f)]))
  assert.equal(pass('check', 'stock').data.viewChecks, 1)
  const policy = dir + 'views.json',
    contract = dir + 'contract.json'
  // The public item stays visible. The quantity now requires inventory access.
  const examples = [
    { case: 'read', step: 1, scope: 'public', grants: [], fields: ['itemId'], actions: ['stock.read'] },
    { case: 'read', step: 1, scope: 'review', grants: [], fields: ['itemId'], actions: ['stock.read'] },
    {
      case: 'read',
      step: 1,
      scope: 'review',
      grants: ['inventory'],
      fields: ['itemId', 'available'],
      actions: ['stock.read'],
    },
  ]
  write(policy, JSON.stringify(examples))
  const undeclared = kkwari('check', 'stock')
  assert.equal(undeclared.status, 1)
  assert.equal(undeclared.data.error.code, 'INVALID_GRANT')
  assert.equal(undeclared.data.error.path, '$[2].grants[0]')
  assert.equal(undeclared.data.runs, 0)
  assert.equal(undeclared.data.effects, 0)
  report.undeclared = { error: undeclared.data.error, ms: undeclared.ms, runs: 0, effects: 0 }
  // Isolate the currently executable public examples to show the independent
  // disclosure failure as well. Then restore the complete future policy.
  write(policy, JSON.stringify(examples.slice(0, 2)))
  const wrong = kkwari('check', 'stock')
  assert.equal(wrong.status, 1)
  assert.equal(wrong.data.error.code, 'VIEW_MISMATCH')
  assert.match(wrong.data.error.path, /^\$\[0\].fields/)
  report.firstMismatch = { error: wrong.data.error, ms: wrong.ms }
  write(policy, JSON.stringify(examples))
  const spec = JSON.parse(read(contract))
  spec.version++
  spec.view.grants = ['inventory']
  spec.view.columns[1].grant = 'inventory'
  write(contract, JSON.stringify(spec))
  const changed = pass('check', 'stock')
  assert.equal(changed.data.viewChecks, 3)
  assert.equal(pass('view', 'stock', '--check').data.viewChecks, 9)
  const invalid = structuredClone(examples)
  invalid[2].readOnly = 'false'
  write(policy, JSON.stringify(invalid))
  const error = kkwari('check', 'stock')
  assert.equal(error.status, 1)
  assert.equal(error.data.runs, 0)
  assert.equal(error.data.effects, 0)
  assert.equal(error.data.error.path, '$[2].readOnly')
  report.invalid = { error: error.data.error, ms: error.ms, runs: 0, effects: 0 }
  write(policy, JSON.stringify(examples))
  const durations = []
  for (let i = 0; i < 8; i++) {
    spec.view.columns[1].ko = i % 2 ? '재고' : '남은 수량'
    write(contract, JSON.stringify(spec))
    const { data, ms, status } = kkwari('check', 'stock')
    assert.equal(status, 0)
    assert.equal(data.rebuilt, true)
    assert.equal(data.viewChecks, 3)
    durations.push(ms)
  }
  report.incremental = { ...distribution(durations), samples: durations }
  report.changes = { scaffold: added.created, policy: added.created.filter((f) => read(f) !== initial[f]) }
  assert.deepEqual(report.changes.policy.sort(), [contract, policy])
  // Exercise the same package API on a new module and a consumer with no
  // business dependencies. Validate exact text independently, including IDs.
  const pkg = pass('pack', 'stock').data
  assert.equal(pkg.viewChecks, 6)
  const script = `
    import {openView} from './${pkg.entry}'
    import {readFileSync} from 'node:fs'
    import {lines} from './examples/lines.mjs'
    const module=await WebAssembly.compile(readFileSync('${pkg.dir}/engine.wasm'))
    const rows=[]
    for(const grants of [[],['inventory']]){
      const perform=async()=>({kind:'fact',api:1,data:{itemId:'ink',available:42}})
      const {controller,close}=await openView({module,scope:'review',grants,perform})
      try{
        const {actions}=controller.getSnapshot()
        rows.push(lines(await controller.send(actions[0],{itemId:'ink'})))
      }finally{await close()}
    }
    console.log(JSON.stringify(rows))
  `
  const result = run(process.execPath, ['--input-type=module', '-e', script])
  assert.equal(result.status, 0, result.stderr)
  const text = JSON.parse(result.stdout)
  assert.equal(text[0].split('\n')[0], '품목 ink')
  assert.doesNotMatch(text[0], /42|재고/)
  assert.equal(text[1].split('\n')[0], '품목 ink · 재고 42')
  report.consumer = {
    file: 'examples/lines.mjs',
    bytes: Buffer.byteLength(read('examples/lines.mjs')),
    ms: result.ms,
    text,
  }
  report.projection = probeProjection(copy)
  console.log(JSON.stringify({ ...report, ok: true }))
} finally {
  copy.close()
}
