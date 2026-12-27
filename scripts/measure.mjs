// Report elapsed wall time from a separate process. The clean copy contains
// no dist or target. Installed JS packages and host Cargo caches can be used.
import assert from 'node:assert/strict'
import { disposable } from './disposable.mjs'
import { machine, distribution } from './stats.mjs'
const N = Number(process.env.KKWARI_SAMPLES ?? 20)
assert.ok(Number.isInteger(N) && N >= 1 && N <= 100)
const copy = disposable()
const { kkwari, read, write, run } = copy
const report = {
  machine: machine(),
  date: new Date(),
  unit: 'ms',
  method:
    'fresh project copy, host Cargo caches available. nearest-rank p50 and p95, process startup through exit. No extra AI runs.',
  samples: N,
  series: {},
}
const pass = (...args) => {
  const x = kkwari(...args)
  assert.equal(x.status, 0, JSON.stringify(x.data.error ?? x.data.reports?.at(-1)))
  assert.equal(x.data.ok, true)
  return x
}
function series(label, fn, count = N) {
  const samples = Array.from({ length: count }, (_, i) => fn(i))
  const times = distribution(samples)
  report.series[label] = { ...times, samples }
  console.error(label, JSON.stringify(times))
}
const call = (...args) => {
  const x = run(...args)
  assert.equal(x.status, 0, x.stderr.slice(-1200) + ' ' + x.stdout.slice(-500))
  return x.ms
}
try {
  const code = 'engine/features/vote/mod.rs'
  const original = read(code)
  const edited = original.replace('.after(180)', '.after(90 + 90)')
  assert.notEqual(original, edited)
  const context = pass('context', 'vote', '--case', 'member')
  report.context = {
    files: Object.keys(context.data.sources),
    sourceBytes: context.data.sourceBytes,
    reportBytes: Buffer.byteLength(JSON.stringify(context.data)),
    ms: context.ms,
  }
  const cold = pass('check', 'vote')
  report.first = { focusMs: cold.ms, focusCases: cold.data.cases, focusRuns: cold.data.runs }
  console.error('Cold vote', cold.ms)
  series('voteNoChange', () => pass('check', 'vote').ms)
  series('voteChanged', (i) => {
    write(code, i % 2 ? original : edited)
    const x = pass('check', 'vote')
    assert.equal(x.data.rebuilt, true)
    assert.equal(x.data.runs, cold.data.runs)
    return x.ms
  })
  write(code, original)
  pass('check', 'vote')
  const path = 'engine/features/vote/cases/lost.json'
  const saved = read(path)
  const wrong = JSON.parse(saved)
  wrong.steps[1].faults.drop = 'false'
  write(path, JSON.stringify(wrong))
  series('voteInvalidScenario', () => {
    const x = kkwari('check', 'vote')
    assert.equal(x.status, 1)
    assert.equal(x.data.error.path, '$.steps[1].faults.drop')
    assert.equal(x.data.effects, 0)
    assert.equal(x.data.runs, 0)
    return x.ms
  })
  write(path, saved)
  series('voteWrongCode', (i) => {
    write(code, original.replace('.after(180)', '.after(' + (181 + i) + ')'))
    const x = kkwari('check', 'vote')
    assert.equal(x.status, 1)
    const failed = x.data.reports.find((r) => !r.ok)
    assert.equal(failed.diff.path, '$.expect.requests[2].afterMs')
    assert.equal(failed.diff.actual, 181 + i)
    assert.equal(failed.mismatches.length, 0)
    return x.ms
  })
  write(code, original)
  const fixed = pass('check', 'vote')
  report.fixedMs = fixed.ms
  const full = pass('check')
  Object.assign(report.first, { allMs: full.ms, allCases: full.data.cases, allRuns: full.data.runs })
  series('allNativeNoChange', () => pass('check').ms)
  series('allNativeChanged', (i) => {
    write(code, i % 2 ? original : edited)
    const x = pass('check')
    assert.equal(x.data.rebuilt, true)
    return x.ms
  })
  write(code, original)
  report.first.releaseBuildMs = call('npm', ['run', 'build:tools'])
  console.error('First production build', report.first.releaseBuildMs)
  const baseline = pass('verify')
  assert.equal(baseline.data.runs, full.data.runs * 2)
  report.first.sixRuns = baseline.data.runs
  report.first.verifyMs = baseline.ms
  series('releaseSixWay', () => pass('verify').ms)
  report.first.ciMs = call('npm', ['run', 'check'])
  series('ciNoChange', () => call('npm', ['run', 'check']))
  report.ok = true
  console.log(JSON.stringify(report, null, 2))
} finally {
  copy.close()
}
