// Synthetic growth experiment. Use the actual scaffold and compiler, with
// one real source change per timed iteration. No paid model or browser.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { disposable } from './disposable.mjs'
import { machine, distribution } from './stats.mjs'
const samples = Number(process.env.KKWARI_SAMPLES ?? 20)
const sizes = (process.env.KKWARI_SIZES ?? '1,10,100,300').split(',').map(Number)
assert.ok(Number.isInteger(samples) && samples >= 1 && samples <= 100)
assert.ok(sizes.every((n, i) => Number.isInteger(n) && n >= 1 && n <= 500 && (!i || sizes[i - 1] < n)))
const report = {
  machine: machine(),
  date: new Date(),
  unit: 'ms',
  samples,
  kind: 'synthetic local workflows',
  runs: [],
}
const copy = disposable({ synthetic: true })
const { kkwari, read, write } = copy
function pass(...args) {
  const r = kkwari(...args)
  assert.equal(r.status, 0, JSON.stringify(r.data.error ?? r.data.reports?.at(-1)))
  assert.equal(r.data.ok, true)
  return r
}
try {
  const added = pass('new', 'tally')
  assert.equal(added.data.created.length, 5)
  const second = kkwari('new', 'tally')
  assert.equal(second.data.error.code, 'MODULE_EXISTS')
  assert.equal(kkwari('new', '../unsafe').data.error.code, 'INVALID_MODULE')
  const path = 'engine/features/tally/mod.rs'
  const a = read(path)
  const b = a.replace(
    'self.count += amount;',
    'self.count = self.count.checked_add(amount).ok_or(Rejection::InvalidInput)?;',
  )
  assert.notEqual(a, b)
  let toggle = false
  const edit = () => {
    toggle = !toggle
    write(path, toggle ? b : a)
  }
  const cold = pass('check', 'tally')
  report.coldMs = cold.ms
  const run = kkwari('local', 'tally', 'run', 'tally.add', '{"amount":4}')
  assert.deepEqual(run.data, { phase: 'counted', tallyCount: 4, actions: ['tally.add', 'tally.clear'] })
  report.localRun = { ms: run.ms, state: run.data.phase }
  const original = read(path)
  write(path, original.replace('self.count += amount;', 'self.count += 2 * amount;'))
  const changed = kkwari('local', 'tally', 'run', 'tally.add', '{"amount":4}')
  assert.equal(changed.data.tallyCount, 8)
  write(path, original)
  report.localRun.usesLatestSource = true
  let total = 1
  let expectedHash
  let expectedPackage
  for (const n of sizes) {
    while (total < n) pass('new', 'extra' + ++total)
    write(path, a)
    toggle = false
    const context = pass('context', 'tally').data
    delete context.elapsedMs
    const bytes = Buffer.from(JSON.stringify(context))
    const hash = createHash('sha256').update(bytes).digest('hex')
    expectedHash ??= hash
    assert.equal(hash, expectedHash)
    const warm = pass('check', 'tally')
    assert.equal(warm.data.commands, 2)
    assert.equal(warm.data.cases, 2)
    const times = []
    for (let j = 0; j < samples; j++) {
      edit()
      const r = pass('check', 'tally')
      assert.equal(r.data.rebuilt, true)
      assert.equal(r.data.runs, 6)
      assert.deepEqual(r.data.modules, ['tally'])
      times.push(r.ms)
    }
    const badCode = 'compile_error!("unrelated failure");'
    if (n >= 2 && !report.isolation) {
      const broken = 'engine/features/extra2/mod.rs'
      const original = read(broken)
      write(broken, badCode)
      const isolated = pass('check', 'tally')
      const rejected = kkwari('check', 'extra2')
      assert.equal(rejected.status, 1)
      assert.equal(rejected.data.runs, 0)
      write(broken, original)
      report.isolation = {
        targetPass: isolated.data.ok,
        brokenModuleRejected: !rejected.data.ok,
        code: rejected.data.error.code,
      }
    }
    const row = {
      features: n,
      contextBytes: bytes.length,
      sourceBytes: context.sourceBytes,
      sourceFiles: Object.keys(context.sources).length,
      contextSha256: hash,
      incremental: distribution(times),
      samples: times,
    }
    report.runs.push(row)
    console.error('Focused changes', n, JSON.stringify(row.incremental))
    if (!process.env.KKWARI_FOCUS_ONLY) {
      const global = pass('check')
      assert.equal(global.data.cases, 2 * n)
      assert.equal(global.data.commands, 2 * n)
      assert.equal(global.data.runs, 6 * n)
      row.fullMs = global.ms
      row.fullBuildMs = global.data.buildMs
      row.fullValidationMs = global.data.validationMs
      console.error('Full build and check', n, global.ms, 'ms')
      // A second team adding hundreds of workflows must not increase a
      // one-feature browser client's code or change its protocol identity.
      write(path, a)
      const packaged = pass('pack', 'tally')
      const { dir, wireId, sizes, runs } = packaged.data
      const clientBytes = Object.entries(sizes).reduce(
        (n, [file, s]) => n + (file.endsWith('.json') ? 0 : s.gzip9),
        0,
      )
      assert.equal(runs, 12)
      const identity = { dir, wireId, clientGzip: clientBytes, wasm: sizes['engine.wasm'] }
      expectedPackage ??= identity
      assert.deepEqual(identity, expectedPackage)
      row.package = { ...identity, runs, ms: packaged.ms }
      console.error('Standalone package', n, clientBytes, 'bytes gzip')
    }
  }
  report.ok = true
  console.log(JSON.stringify(report, null, 2))
} finally {
  copy.close()
}
