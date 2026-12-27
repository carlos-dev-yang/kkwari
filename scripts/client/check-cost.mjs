// Measure the optional all-feature CLI graph. Never mutate live sources.
import assert from 'node:assert/strict'
import { rules } from './edits.mjs'
import { disposable } from '../disposable.mjs'
import { distribution } from '../stats.mjs'
import { startCost } from './cost-run.mjs'

const finish = startCost('check-cost')

function exercise(incremental) {
  const lab = disposable()
  const env = { ...process.env, CARGO_PROFILE_DEV_INCREMENTAL: String(incremental) }
  const disk = () => Number.parseInt(lab.run('du', ['-sk', 'target/kkwari-dev']).stdout, 10)
  const path = 'engine/features/market/mod.rs',
    source = lab.read(path)
  const data = []
  function check(label, cases) {
    const r = lab.run('./kkwari', ['check', '--json'], { env })
    assert.equal(r.status, 0, r.stderr.slice(-700) + r.stdout.slice(-280))
    const d = JSON.parse(r.stdout)
    assert.ok(d.ok)
    assert.equal(d.rebuilt, label !== 'unchanged')
    assert.equal(d.cases, cases)
    assert.equal(d.runs, 3 * cases)
    return {
      label,
      rebuilt: d.rebuilt,
      cases: d.cases,
      runs: d.runs,
      totalMs: r.ms,
      buildMs: d.buildMs,
      validationMs: d.validationMs,
      diskKiB: disk(),
    }
  }
  try {
    let n = 0
    for (const extra of [0, 90]) {
      while (n < extra) {
        const r = lab.kkwari('new', 'stock' + ++n, '--api')
        assert.equal(r.status, 0)
      }
      const cases = 87 + extra * 2
      if (extra) lab.write(path, source)
      const initial = check('initial', cases)
      const warm = check('unchanged', cases)
      const changes = rules.slice(0, 3).map(([name, from, to]) => {
        assert.equal(source.split(from).length, 2)
        lab.write(path, source.replace(from, to))
        return check(name, cases)
      })
      const build = distribution(changes.map((x) => x.buildMs))
      const total = distribution(changes.map((x) => x.totalMs))
      data.push({ features: 10 + extra, incremental, initial, warm, changes, build, total })
      console.error(
        incremental ? 'incremental' : 'compact',
        10 + extra,
        'features',
        build.p50,
        total.p50,
        'ms',
        disk(),
        'KiB',
      )
    }
    return data
  } finally {
    lab.close()
  }
}
console.log(
  JSON.stringify(
    finish({
      incremental: exercise(true),
      compact: exercise(false),
    }),
    null,
    2,
  ),
)
