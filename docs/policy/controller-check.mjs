// Separate, paired change experiment. Run only in disposable copies. Retain
// the existing B+ and C consumers and compare the same seven roles and prices.
// The JS control gets its own honest preflight guard and publication check.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { disposable } from '../../scripts/disposable.mjs'
import { machine, distribution } from '../../scripts/stats.mjs'
import { root } from '../../node/paths.mjs'
import task from './controller-task.json' with { type: 'json' }

function fingerprint() {
  const h = createHash('sha256')
  for (const path of [
    'docs/policy/controller-check.mjs',
    'docs/policy/controller-task.json',
    'docs/policy/controller-runner.mjs',
    'scripts/compare-views.mjs',
    'tests/controller/press.json',
  ]) {
    h.update(path + '\0')
      .update(readFileSync(root + path))
      .update('\0')
  }
  return h.digest('hex')
}
const fingerprintOfApp = JSON.parse(
  execFileSync(process.execPath, [root + 'scripts/evidence.mjs', '--check'], { encoding: 'utf8' }),
).source
if (process.argv[2] === '--check') {
  const saved = JSON.parse(readFileSync(root + 'evidence/controller-pair.json'))
  assert.equal(saved.source, fingerprintOfApp)
  assert.equal(saved.harness, fingerprint())
  assert.equal(saved.ok, true)
  for (const arm of ['B+', 'C']) {
    assert.equal(saved[arm].original.passed, 7)
    assert.equal(saved[arm].original.calls, 14)
    assert.equal(saved[arm].unmodified.passed, 3)
    assert.equal(saved[arm].unmodified.diff.path, '$[0].fields[4]')
    assert.equal(saved[arm].unmodified.diff.actual, 'packs')
    assert.equal(saved[arm].unmodified.diff.expected, 'printKrw')
    assert.equal(saved[arm].restricted.passed, 7)
    assert.equal(saved[arm].released.passed, 7)
    assert.equal(saved[arm].released.calls, 16)
    assert.equal(saved[arm].rejected.error.path, '$.reads.estimates.fields[4]')
    assert.equal(saved[arm].typo.error.path, arm === 'C' ? '$.view.columns[4].grant' : '$.host.packs')
    assert.deepEqual(
      saved[arm].released.published,
      task.examples.map((e) => e.totalKrw),
    )
    assert.equal(saved[arm].rejected.error.code, 'PRIVATE_FIELD')
    assert.equal(saved[arm].rejected.calls, 0)
    assert.equal(saved[arm].typo.error.code, 'INVALID_GRANT')
    assert.equal(saved[arm].typo.calls, 0)
    assert.equal(saved[arm].rounds.length, 6)
    assert.deepEqual(saved[arm].cost, distribution(saved[arm].rounds.map((r) => r.ms)))
    for (const [index, r] of saved[arm].rounds.entries()) {
      assert.ok(Number.isFinite(r.ms) && r.ms > 0)
      assert.equal(r.allow, index % 2 === 0)
      assert.equal(r.rebuilt, arm === 'C')
      assert.equal(r.passed, 7)
      assert.deepEqual(r.published, saved[arm].released.published)
      assert.equal(r.calls, 16)
    }
  }
  assert.equal(saved['B+'].compilerOnly.stillSelected, true)
  assert.equal(saved.C.oldPin.error.code, 'CONTRACT_MISMATCH')
  assert.equal(saved.C.oldPin.error.path, '$.reads.estimates.contract')
  assert.equal(saved.C.oldPin.calls, 0)
  assert.equal(saved['B+'].compilerOnly.calls, 0)
  console.log('Verified paired policy change inputs and outcomes.')
  process.exit()
}
const output = {
  source: fingerprintOfApp,
  harness: fingerprint(),
  date: new Date(),
  machine: machine(),
  unit: 'ms',
  method:
    'Fresh copies. Native. Each arm uses the same compiler invocation, seven roles, attempted saves, fields, independent totals, and publication plan. B+ adds explicit spelling and prepublication checks to its host filter. C uses built-in Rust checks. Times include process launch, current-source compilation and tests. Host edits do not recompile Rust. No browser or model. Documentation rendering cost excluded.',
}
const inputs = 'tests/controller/press.json'
const main = 'scripts/compare-views.mjs'
const contract = 'engine/features/press/contract.json'
const selector = 'publication/reads/estimates.json'
const source = readFileSync(root + main, 'utf8')
const cut = 'function values(view)'
const place = "const fields = grants.includes('sourcing') ? [...basic, 'vendorId'] : basic"
assert.equal(source.split(cut).length, 2)
assert.equal(source.split(place).length, 2)
const client = source.slice(0, source.indexOf(cut)).replace(place, 'const fields = hostFields(grants)')
const runner = readFileSync(root + 'docs/policy/controller-runner.mjs', 'utf8')
const setup = `
 import {compile} from './scripts/compile.mjs'
 try{
    const {rebuilt}=compile(undefined,performance.now(),{publication:true})
    const {probe}=await import('./scripts/change-case.mjs')
    console.log(JSON.stringify({...await probe(),rebuilt}))
 }catch(e){
    if(!e.diagnostic)throw e
    console.log(JSON.stringify({calls:0,error:e.diagnostic}))
 }
`
function experiment(arm) {
  const copy = disposable()
  const { read, write, run } = copy
  const save = (file, data) => write(file, JSON.stringify(data))
  const base = JSON.parse(read(inputs))
  assert.equal(task.module, 'press')
  assert.equal(task.case, 'read')
  assert.equal(task.field, 'packs')
  const privateCases = structuredClone(base)
  for (const r of privateCases)
    if (!r.grants.includes(task.requires)) r.fields = r.fields.filter((k) => k !== task.field)
  const spec = JSON.parse(read(contract))
  const pin = JSON.parse(read(selector))
  assert.deepEqual(
    pin.inputs,
    task.examples.map((e) => e.input),
  )
  write('bootstrap.mjs', setup)
  write('scripts/change-case.mjs', client + runner)
  save('scripts/paired-task.json', task)
  const setRole = (role) => {
    if (arm === 'B+')
      write('scripts/paired-policy.mjs', 'export const access = ' + JSON.stringify(role) + '\n')
    else {
      spec.version++
      spec.view.columns.find((c) => c.path === 'estimate.' + task.field).grant = role
      save(contract, spec)
    }
  }
  const launch = (mode = 'all') => {
    const r = run(process.execPath, ['bootstrap.mjs', arm, mode])
    assert.equal(r.status, 0, r.stderr.slice(-800))
    return { ms: r.ms, ...JSON.parse(r.stdout) }
  }
  const results = {
    changed: arm === 'B+' ? ['host policy', 'publication/reads/estimates.json'] : [contract, selector],
  }
  const requireError = (stage, code, path) => {
    assert.equal(stage.error?.code, code, JSON.stringify(stage))
    assert.equal(stage.error.path, path)
    assert.equal(stage.calls, 0)
  }
  write('scripts/paired-policy.mjs', "export const access = 'public'\n")
  return {
    start() {
      results.original = launch('roles')
      assert.equal(results.original.passed, 7)
      save(inputs, privateCases)
      results.unmodified = launch('roles')
      assert.equal(results.unmodified.passed, 3)
      setRole(task.misspelled)
      results.typo = launch()
      requireError(results.typo, 'INVALID_GRANT', arm === 'C' ? '$.view.columns[4].grant' : '$.host.packs')
      setRole(task.requires)
      results.restricted = launch('roles')
      assert.equal(results.restricted.passed, 7, JSON.stringify(results.restricted))
      if (arm === 'C') {
        results.oldPin = launch()
        requireError(results.oldPin, 'CONTRACT_MISMATCH', '$.reads.estimates.contract')
        pin.contract = spec.version
        save(selector, pin)
      } else {
        // Inspect only the unextended compiler to determine whether it sees
        // a purely host-side change. Do not publish anything in this step.
        results.compilerOnly = launch('plan-only')
        assert.equal(results.compilerOnly.stillSelected, true)
        assert.equal(results.compilerOnly.calls, 0)
      }
      results.rejected = launch()
      requireError(results.rejected, 'PRIVATE_FIELD', '$.reads.estimates.fields[4]')
      pin.fields = task.public
      save(selector, pin)
      results.released = launch()
      assert.equal(results.released.passed, 7)
      assert.deepEqual(
        results.released.published,
        task.examples.map((e) => e.totalKrw),
      )
      results.rounds = []
      output[arm] = results
    },
    change(allow) {
      save(inputs, allow ? base : privateCases)
      setRole(allow ? 'public' : task.requires)
      if (arm === 'C') {
        pin.contract = spec.version
        save(selector, pin)
      }
      const { passed, published, ms, calls, rebuilt } = launch()
      assert.equal(passed, 7)
      assert.equal(rebuilt, arm === 'C')
      assert.deepEqual(
        published,
        task.examples.map((e) => e.totalKrw),
      )
      results.rounds.push({ allow, ms, calls, rebuilt, passed, published })
    },
    finish() {
      results.cost = distribution(results.rounds.map((r) => r.ms))
    },
    close: copy.close,
  }
}
const arms = [experiment('B+'), experiment('C')]
try {
  for (const a of arms) a.start()
  for (let i = 0; i < 6; i++) for (const a of i % 2 ? [...arms].reverse() : arms) a.change(i % 2 === 0)
  for (const a of arms) a.finish()
  output.ok = true
  console.log(JSON.stringify(output, null, 2))
} finally {
  for (const a of arms) a.close()
}
