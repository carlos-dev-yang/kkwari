// Optional measurement on a disposable installation. Never time a development
// checkout as a proxy for a customer's app. Only JSON goes to stdout.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { archiveName } from './release.mjs'
import { gzipSync } from 'node:zlib'

const args = process.argv.slice(2)
const defaults = args.length === 1 && args[0] === '--cargo-defaults'
assert.ok(!args.length || defaults, 'Usage: node scripts/framework/measure.mjs [--cargo-defaults]')
const tar = resolve(import.meta.dirname, '../../dist/framework', archiveName)
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
const tarball = { bytes: lstatSync(tar).size, sha256: sha(tar) }
const app = mkdtempSync(join(tmpdir(), 'kkwari measurement '))
const path = (name) => join(app, name)
const command = path('node_modules/.bin/kkwari')
const wasm = path('dist/kkwari/engine.wasm')
const ms = (start) => Math.round(performance.now() - start)
// Cargo hard-links some artifacts. Report file lengths once per inode.
// Block accounting comes from the filesystem, not a free-space delta.
function sizes(folder) {
  const seen = new Set()
  let bytes = 0
  let blocks = 0
  for (const entry of readdirSync(folder, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue
    const file = lstatSync(join(entry.parentPath, entry.name), { bigint: true })
    const key = String(file.dev) + '/' + file.ino
    if (seen.has(key)) continue
    seen.add(key)
    bytes += Number(file.size)
    blocks += Number(file.blocks)
  }
  return { bytes, allocated: blocks * 512 }
}

function run(tool, args, expected = 0) {
  const start = performance.now()
  const result = spawnSync(tool, args, { cwd: app, timeout: 240000, encoding: 'utf8' })
  const elapsed = ms(start)
  assert.ifError(result.error)
  assert.equal(
    result.status,
    expected,
    [args.join(' '), result.stdout, result.stderr].join('\n').slice(0, 1600),
  )
  return { elapsed, text: result.stdout.trim() }
}

function verify(args, expected = 0) {
  const { elapsed, text } = run(command, [...args, '--brief'], expected)
  const report = JSON.parse(text)
  assert.equal(report.ok, !expected)
  console.error(args.join(' '), elapsed + 'ms', report.error?.path ?? '')
  return { elapsed, report }
}

function build(changed) {
  const { elapsed, report } = verify(['build'])
  assert.equal(report.changed, changed)
  assert.equal(report.wasmSha256, sha(wasm))
  const cache = sizes(path('.kkwari'))
  return {
    elapsed,
    native: report.nativeMs,
    wasm: report.wasmMs,
    runs: report.runs,
    cacheBytes: cache.bytes,
    cacheBlockBytes: cache.allocated,
    outputBytes: sizes(path('dist/kkwari')).bytes,
    wasmBytes: report.wasmBytes,
    wasmGzip9: gzipSync(readFileSync(wasm), { level: 9 }).length,
    wireId: report.wireId,
    wasmSha256: report.wasmSha256,
  }
}

const repeat = (operation) => Array.from({ length: 3 }, operation)
try {
  writeFileSync(path('package.json'), JSON.stringify({ name: 'measurement', private: true, type: 'module' }))
  const install = run('npm', [
    'install',
    '--save-dev',
    '--offline',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    '--cache',
    path('cache'),
    tar,
  ])
  assert.equal(sha(tar), tarball.sha256)
  run(command, ['init'])
  // Compare the same archive with and without the generated profile settings.
  // Explicit strip="none" would override Cargo's own handling of debug data.
  const manifest = path('engine/Cargo.toml')
  const originalManifest = readFileSync(manifest, 'utf8')
  const profiles = originalManifest.match(
    /\[profile\.dev\]\s*debug = 0\s*incremental = false\s*\[profile\.release\]\s*opt-level = "s"\s*strip = "symbols"\s*$/,
  )
  assert.ok(profiles, 'Review the control arm after changing the generated profiles.')
  if (defaults) writeFileSync(manifest, originalManifest.slice(0, profiles.index))
  run(command, ['new', 'meter'])
  run(command, ['new', 'stock', '--api'])
  const focus = () => verify(['check', 'meter']).elapsed
  const coldCheck = focus()
  const warmCheck = repeat(focus)
  const switchToStock = verify(['check', 'stock']).elapsed
  const first = build(true)
  assert.equal(first.runs, 24)
  const unchanged = repeat(() => build(false))

  // Each new policy temporarily refuses one quantity. Specify the result first
  // and check that the previous policy really fails at the new expectation.
  const rule = path('engine/features/meter/mod.rs')
  const original = readFileSync(rule, 'utf8')
  const edits = []
  let previous = first
  for (const amount of [101, 102, 103, 104, 105]) {
    const scenario = {
      name: 'The paused quantity must preserve the count',
      scope: 'public',
      steps: [
        { action: 'meter.add', input: { amount: 9 } },
        { action: 'meter.add', input: { amount }, reject: 'INVALID_INPUT' },
      ],
      expect: { phases: ['blank', 'counted', 'counted'], effects: [], meterCount: 9 },
    }
    writeFileSync(path('engine/features/meter/cases/paused.json'), JSON.stringify(scenario))
    const failed = verify(['check', 'meter', '--case', 'paused'], 1)
    assert.equal(failed.report.error.file, 'meter/paused')
    assert.equal(failed.report.error.path, '$.steps[1].reject')
    assert.equal(sha(wasm), previous.wasmSha256)
    const updated = original.replace(
      'if self.count + amount >',
      'if amount == ' + amount + ' || self.count + amount >',
    )
    assert.notEqual(original, updated)
    writeFileSync(rule, updated)
    const green = verify(['check', 'meter'])
    assert.equal(green.report.runs, 9)
    const built = build(true)
    assert.equal(built.runs, 30)
    assert.equal(built.wireId, first.wireId)
    assert.notEqual(built.wasmSha256, previous.wasmSha256)
    edits.push({ amount, detect: failed.elapsed, check: green.elapsed, build: built })
    previous = built
  }
  const again = build(false)
  assert.equal(again.wasmSha256, previous.wasmSha256)
  console.log(
    JSON.stringify(
      {
        ok: true,
        unit: 'ms',
        tarball,
        profiles: defaults ? 'cargo' : 'init',
        manifestSha256: sha(manifest),
        platform: process.platform,
        arch: process.arch,
        node: process.version,
        profileOverrides: Object.fromEntries(
          [
            'CARGO_PROFILE_DEV_DEBUG',
            'CARGO_PROFILE_DEV_INCREMENTAL',
            'CARGO_INCREMENTAL',
            'CARGO_PROFILE_RELEASE_OPT_LEVEL',
            'CARGO_PROFILE_RELEASE_STRIP',
            'CARGO_PROFILE_RELEASE_LTO',
            'CARGO_PROFILE_RELEASE_CODEGEN_UNITS',
          ]
            .filter((name) => process.env[name] !== undefined)
            .map((name) => [name, process.env[name]]),
        ),
        npm: run('npm', ['--version']).text,
        rust: run('rustc', ['--version']).text,
        install: install.elapsed,
        coldCheck,
        warmCheck,
        switchToStock,
        first,
        unchanged,
        edits,
        again,
      },
      null,
      2,
    ),
  )
} finally {
  rmSync(app, { recursive: true, force: true, maxRetries: 3 })
}
