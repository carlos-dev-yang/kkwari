// Compare scheduling only, without reusing the compiled target directories.
// Each arm still validates the focused Wasm package, builds the browser
// bindings, validates the static site and runs the same production workflow.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { disposable } from './disposable.mjs'
import { distribution, machine } from './stats.mjs'
import { digest } from '../publication/core.mjs'
const count = Number(process.env.KKWARI_RELEASE_SAMPLES ?? 2)
assert.ok(Number.isInteger(count) && count >= 1 && count <= 10)
const rows = []
const report = {
  machine: machine(),
  date: new Date(),
  count,
  unit: 'ms',
  rows,
  method:
    'Alternate schedule order. Independent source copies with installed JS packages and host Cargo registry, no target or dist. Measure npm run build:tools through exit, one immediate warm repeat. Compare actual deployment bytes.',
}
const artifacts = [
  'engine.wasm',
  'guard.wasm',
  'studio/press.wasm',
  'contract.json',
  'release',
  'public/current',
  'public-form.mjs',
]
function measure(mode) {
  const copy = disposable()
  const env = { ...process.env, KKWARI_BUILD_MODE: mode }
  for (const name of [
    'CARGO_BUILD_JOBS',
    'CARGO_TARGET_DIR',
    'KKWARI_ONLY',
    'KKWARI_DEV_DIR',
    'KKWARI_PUBLIC_ENDPOINT',
    'KKWARI_PUBLIC_TOKEN',
  ])
    delete env[name]
  const build = () => {
    const result = copy.run('npm', ['run', 'build:tools'], { env })
    assert.equal(result.status, 0, result.stderr.slice(-1400))
    assert.ok(result.stderr.includes('kkwari build ' + mode))
    const stages = Object.fromEntries(
      [...result.stderr.matchAll(/kkwari build (\w+) (\d+) ms/g)].map((m) => [m[1], Number(m[2])]),
    )
    assert.equal(Object.keys(stages).length, 4)
    const hashes = Object.fromEntries(
      artifacts.map((name) => [name, digest(readFileSync(join(copy.dir, 'dist', name)))]),
    )
    report.hashes ??= hashes
    assert.deepEqual(hashes, report.hashes)
    return { ms: result.ms, stages }
  }
  try {
    const cold = build(),
      warm = build()
    console.error(mode, JSON.stringify({ cold, warm }))
    rows.push({ mode, cold, warm })
  } finally {
    copy.close()
  }
}
for (let i = 0; i < count; i++)
  for (const mode of i % 2 ? ['parallel', 'serial'] : ['serial', 'parallel']) measure(mode)
for (const mode of ['serial', 'parallel']) {
  const cases = rows.filter((r) => r.mode === mode)
  report[mode] = {
    cold: distribution(cases.map((c) => c.cold.ms)),
    warm: distribution(cases.map((c) => c.warm.ms)),
  }
}
report.ok = true
console.log(JSON.stringify(report, null, 2))
