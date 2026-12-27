// Reproducible edit/diagnose/restore exercise. Only the private copy is
// mutated. Every pass executes the independent assertions, including red.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readdirSync, existsSync } from 'node:fs'
import { disposable } from '../disposable.mjs'
import { distribution } from '../stats.mjs'
import { baseline, startCost } from './cost-run.mjs'
import { rules } from './edits.mjs'
import { fingerprint } from './fingerprint.mjs'
const compact = !process.argv.includes('--incremental')
const marketCases = 10 // Eight store workflows and two isolated order reads.
const edits = Number(process.env.KKWARI_EDITS ?? 12)
assert.ok(Number.isSafeInteger(edits) && edits >= 2 && edits <= 60)
const finish = startCost(compact ? 'build' : 'build-incremental')
const root = disposable()
const goCache = join(root.dir, '.go-cache')
const env = { ...process.env, GOCACHE: goCache }
const run = (cmd, args = []) => root.run(cmd, args, { env })
const pass = (r) => {
  assert.equal(r.status, 0, r.stderr.slice(-1400) + ' ' + r.stdout.slice(-340))
  return r
}
const measured = () => {
  const result = {}
  for (const [k, dir] of Object.entries({
    wasm: 'target/kkwari-browser',
    native: 'target/kkwari-dev',
    go: '.go-cache',
    site: 'dist/client/site',
    deliverable: 'dist/client',
  }))
    result[k] = Number.parseInt(pass(run('du', ['-sk', dir])).stdout, 10)
  return result
}
function build() {
  const result = pass(run('npm', ['run', '--silent', 'build']))
  const output = JSON.parse(result.stdout.trim())
  assert.equal(output.ok, true)
  const paths = readdirSync(join(root.dir, 'dist/client/site/engine'))
  const files = paths.filter((x) => x.endsWith('.wasm'))
  assert.equal(files.length, 4)
  assert.equal(paths.length, 8)
  return {
    wallMs: result.ms,
    scriptMs: output.ms,
    uiMs: output.uiMs,
    rustMs: output.rustMs,
    goMs: output.go.ms,
    goBytes: output.go.bytes,
    hashes: Object.fromEntries(output.modules.map((r) => [r.id, r.hash])),
    rebuilt: output.modules.filter((x) => x.rebuilt).map((x) => x.id),
    compiled: output.compiled,
    cargoMs: output.cargoMs,
    gzip: output.modules.reduce((s, x) => s + x.compressed, 0),
    modules: output.modules,
  }
}
function check(expectGreen) {
  const result = run('./kkwari', ['check', 'market', '--json'])
  const r = JSON.parse(result.stdout)
  assert.equal(r.ok, expectGreen)
  assert.equal(result.status, expectGreen ? 0 : 1)
  // Both history cases follow the first total check. Keep the original
  // early-stop bound when the intentionally incorrect total is detected.
  if (expectGreen) assert.equal(r.cases, marketCases)
  else assert.ok(r.cases > 0 && r.cases <= 8)
  assert.equal(r.runs, r.cases * 3)
  const red = r.reports.find((x) => !x.ok)
  let issue
  if (!expectGreen) {
    assert.ok(red && !r.error, 'must reach the independent outcome check')
    const why = red.diff ?? red.error ?? red.mismatches?.[0]?.diff
    assert.match(JSON.stringify(why), /totalKrw/i)
    issue = { example: red.file, why }
  }
  return { wallMs: result.ms, cargoMs: r.buildMs, rebuilt: r.rebuilt, cases: r.cases, runs: r.runs, issue }
}
function headless() {
  const runProof = pass(run(process.execPath, ['tests/client/headless.mjs']))
  return { ...JSON.parse(runProof.stdout), wallMs: runProof.ms }
}
const rows = []
function lap(kind, green = true, proof = false) {
  const web = build(),
    native = check(green)
  const row = { kind, web, native, ...(proof ? { proof: headless() } : {}), diskKiB: measured() }
  rows.push(row)
  console.error(
    kind,
    web.wallMs,
    native.wallMs,
    'ms',
    web.rebuilt.join(',') || 'reuse',
    JSON.stringify(row.diskKiB),
  )
  return row
}
const summary = (items) =>
  Object.fromEntries(
    ['web.wallMs', 'web.rustMs', 'web.uiMs', 'web.goMs', 'native.wallMs', 'native.cargoMs'].map((k) => {
      const [section, key] = k.split('.')
      return [k, distribution(items.map((x) => x[section][key]))]
    }),
  )
const source = 'engine/features/market/mod.rs',
  original = root.read(source)
const target = 'self.subtotal() + self.shipping()'
assert.equal(original.split(target).length, 2)
try {
  assert.ok(
    !existsSync(join(root.dir, 'target')) && !existsSync(join(root.dir, 'dist')) && !existsSync(goCache),
  )
  const cold = lap('empty-project', true, true)
  const product = baseline(root.dir)
  assert.equal(cold.web.rebuilt.length, 4)
  const warm = []
  for (let n = 0; n < 5; n++) {
    const r = lap('warm-' + (n + 1), true, n < 3)
    assert.deepEqual(r.web.rebuilt, [])
    assert.equal(r.web.compiled, 0)
    assert.deepEqual(r.web.hashes, cold.web.hashes)
    assert.equal(r.native.rebuilt, false)
    warm.push(r)
  }
  // Generating a feature outside the application must not invalidate it.
  pass(run('./kkwari', ['new', 'sparetrial']))
  const spare = lap('unrelated-new-feature')
  assert.deepEqual(spare.web.hashes, cold.web.hashes)
  assert.equal(spare.web.compiled, 0)
  assert.equal(spare.native.rebuilt, false)
  // Five independent rewrites, not edits to the expected totals. A passing
  // check must run every case, including the real client/Go smoke test.
  const changed = []
  for (const [name, from, to] of rules) {
    assert.equal(original.split(from).length, 2, 'verify the source condition for ' + name)
    root.write(source, original.replace(from, to))
    const r = lap('equivalent-' + name, true, true)
    assert.equal(r.native.rebuilt, true)
    assert.equal(r.native.runs, marketCases * 3)
    assert.deepEqual(r.web.rebuilt, ['market'])
    assert.deepEqual({ ...r.web.hashes, market: cold.web.hashes.market }, cold.web.hashes)
    assert.equal(r.proof.order, 56000)
    changed.push(r)
  }
  const modified = []
  for (let i = 1; i <= edits; i++) {
    root.write(source, original.replace(target, target + ' + ' + i))
    const r = lap('wrong-total-by-' + i, false)
    assert.deepEqual(r.web.rebuilt, ['market'])
    assert.equal(r.native.rebuilt, true)
    const { market, ...others } = r.web.hashes
    assert.notEqual(market, cold.web.hashes.market)
    assert.deepEqual({ ...others, market: cold.web.hashes.market }, cold.web.hashes)
    modified.push(r)
  }
  assert.equal(new Set(modified.map((x) => x.web.hashes.market)).size, edits)
  root.write(source, original)
  const restored = lap('restored', true, true)
  assert.deepEqual(restored.web.hashes, cold.web.hashes)
  assert.deepEqual(fingerprint(root.dir), product)
  assert.deepEqual(restored.web.rebuilt, ['market'])
  // An unsuccessful build must leave the executable and site together.
  root.write(source, original + '\nnot valid Rust!\n')
  const failed = run('npm', ['run', '--silent', 'build'])
  assert.notEqual(failed.status, 0)
  assert.match(failed.stderr, /market/)
  assert.deepEqual(fingerprint(root.dir), product)
  const saved = join(root.dir, 'dist/client/site/engine')
  assert.ok(existsSync(join(saved, 'market-' + cold.web.hashes.market + '.wasm')))
  assert.deepEqual(readdirSync(join(root.dir, 'dist')), ['client'])
  root.write(source, original)
  const final = lap('after-rejected-build', true, true)
  assert.deepEqual(final.web.hashes, cold.web.hashes)
  const growth = (a, b) => Object.fromEntries(Object.keys(a).map((k) => [k, b[k] - a[k]]))
  console.log(
    JSON.stringify(
      finish({
        edits,
        compact,
        product,
        method:
          'Private source tree. Empty project target, dist and GOCACHE. Offline, installed npm packages and Cargo/Go module sources. npm run build and ./kkwari check market --json timed separately. Five independent equivalent Rust rewrites run every check. Wrong totals stop at the first difference. Failed build uses a compiler error. Disk via du -sk. Go runs concurrently with client build.',
        warm: summary(warm),
        passing: {
          ...summary(changed),
          'proof.wallMs': distribution(changed.map((x) => x.proof.wallMs)),
          'total.wallMs': distribution(changed.map((x) => x.web.wallMs + x.native.wallMs + x.proof.wallMs)),
        },
        changed: summary(modified),
        checkGrowthKiB: growth(warm.at(-1).diskKiB, restored.diskKiB),
        repeatedGrowthKiB: growth(modified[0].diskKiB, modified.at(-1).diskKiB),
        badBuild: { status: failed.status, keptPrevious: true },
        rows,
      }),
      null,
      2,
    ),
  )
} finally {
  root.close()
}
