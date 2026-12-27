// This file runs as scripts/framework/verify-app.mjs in the extracted source.
// Compare the installed CLI with the external acceptance case. No checkout or registry.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checkClient } from './check-clients.mjs'

const source = JSON.parse(readFileSync('package.json'))
assert.equal(source.name, 'kkwari-source-candidate')
assert.equal(source.private, true)
assert.match(source.version, /^\d+\.\d+\.\d+$/)
const filename = 'kkwari-' + source.version + '.tgz'
const work = mkdtempSync(join(tmpdir(), 'kkwari consumer '))
const app = join(work, 'new app')
const read = file => readFileSync(join(app, file))
const write = (file, data) => writeFileSync(join(app, file), data)
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const env = {
  PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: work,
  npm_config_cache: join(work, 'npm-cache'),
  npm_config_userconfig: join(work, 'user.npmrc'),
  npm_config_globalconfig: join(work, 'global.npmrc'),
  npm_config_update_notifier: 'false',
}
for (const key of ['LANG', 'LC_ALL', 'LC_CTYPE', 'CARGO_HOME', 'CARGO_NET_OFFLINE', 'RUSTUP_HOME',
  'RUSTUP_TOOLCHAIN', 'DEVELOPER_DIR', 'SDKROOT']) {
  if (process.env[key]) env[key] = process.env[key]
}

function run(command, args, status = 0) {
  const result = spawnSync(command, args, { cwd: app, env, encoding: 'utf8', timeout: 360000 })
  assert.ifError(result.error)
  assert.equal(result.status, status, [args.join(' '), result.stdout, result.stderr].join('\n').slice(0, 1600))
  return result.stdout
}
function cli(...args) {
  const last = args.at(-1)
  const expected = last === false ? args.pop() : true
  const report = JSON.parse(run(join(app, 'node_modules/.bin/kkwari'), args, expected ? 0 : 1))
  assert.equal(report.ok, expected)
  return report
}
function counts(report, cases, runs, views) {
  assert.deepEqual([report.cases, report.runs, report.viewChecks], [cases, runs, views])
}

try {
  mkdirSync(join(app, 'vendor'), { recursive: true })
  write('package.json', '{"name":"counter-app","private":true,"type":"module"}\n')
  copyFileSync(join('dist/framework', filename), join(app, 'vendor', filename))
  run('npm', ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--save-dev',
    './vendor/' + filename])
  const lock = JSON.parse(read('package-lock.json')).packages
  assert.deepEqual(Object.keys(lock).sort(), ['', 'node_modules/kkwari'])
  assert.equal(lock['node_modules/kkwari'].version, source.version)
  assert.equal(lock['node_modules/kkwari'].resolved, 'file:vendor/' + filename)
  const installed = JSON.parse(read('node_modules/kkwari/package.json'))
  assert.equal(installed.private, true)
  assert.equal(installed.license, source.license)
  const files = readdirSync(join(app, 'node_modules/kkwari'))
  for (const folder of ['examples', 'evidence', 'experiments', 'docs']) assert(!files.includes(folder))
  cli('init')
  assert.deepEqual(readdirSync(join(app, 'engine/features')), [])
  if (source.license === 'MIT') {
    assert.deepEqual(read('node_modules/kkwari/LICENSE'), readFileSync('LICENSE'))
    assert.deepEqual(read('engine/AGENTS.md'), read('node_modules/kkwari/AGENTS.md'))
  }
  cli('new', 'meter')
  assert.ok(cli('context', 'meter', '--case', 'add').sources['cases/add.json'])
  counts(cli('check', 'meter', '--brief'), 2, 6, 1)
  const cases = join(process.cwd(), 'examples/acceptance')
  const suite = ['check', 'meter', '--against', cases, '--brief']
  // A rule that silently clips a large addition still passes both starter
  // cases. Change only the temporary app and require the independent case
  // to catch that particular error before the unmodified app is built.
  const rule = 'engine/features/meter/mod.rs'
  const correct = read(rule).toString()
  const clipping = correct
    .replace('if self.count + amount > 10000 {', 'if self.count == 10000 {')
    .replace('self.count += amount;', 'self.count = (self.count + amount).min(10000);')
  assert.notEqual(clipping, correct)
  write(rule, clipping)
  counts(cli('check', 'meter', '--brief'), 2, 6, 1)
  const clipped = cli(...suite, false)
  assert.deepEqual(clipped.error, {
    code: 'CASE_MISMATCH', file: 'external/capacity.json', path: '$.steps[1].reject',
    expected: 'INVALID_INPUT', actual: 'accepted',
  })
  write(rule, correct)
  const capacity = cli(...suite)
  counts(capacity, 3, 9, 1)
  assert.equal(capacity.effects, 0)
  const clients = {}
  if (existsSync(join(app, 'node_modules/kkwari/packages/kkwari/headless.mjs'))) {
    for (const mode of ['run', 'mcp']) clients[mode] = await checkClient(mode, app, env)
  }
  cli('new', 'stock', '--api')
  const fixture = 'engine/features/stock/cases/reject.json'
  const original = read(fixture)
  const invalid = JSON.parse(original)
  assert.equal(invalid.steps[1].faults.malformed, true)
  invalid.steps[1].faults.malformed = 'false'
  write(fixture, JSON.stringify(invalid))
  const rejected = cli('check', '--brief', false)
  assert.equal(rejected.runs, 0)
  assert.equal(rejected.error.path, '$.steps[1].faults.malformed')
  write(fixture, original)
  const checked = cli('check', '--brief')
  counts(checked, 4, 12, 2)
  const built = cli('build', '--brief')
  counts(built, 4, 24, 4)
  assert.deepEqual(built.modules, ['meter', 'stock'])
  assert.equal(built.requiresEndpoint, true)
  assert.equal(built.entry, 'dist/kkwari/index.mjs')
  const extended = cli('build', '--against', cases, '--brief')
  counts(extended, 5, 30, 4)
  assert.equal(extended.changed, false)
  assert.equal(extended.wasmSha256, built.wasmSha256)
  const sdk = await import(pathToFileURL(join(app, built.entry)))
  assert.equal(typeof sdk.startKkwari, 'function')
  const wasm = read('dist/kkwari/engine.wasm')
  assert.equal(digest(wasm), built.wasmSha256)
  assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(wasm)), [])
  console.log(JSON.stringify({
    ok: true, version: source.version, node: process.version, packageSha256: digest(read('vendor/' + filename)),
    modules: built.modules, cases: checked.cases, nativeRuns: checked.runs, buildRuns: built.runs,
    capacityCheck: { cases: capacity.cases, runs: capacity.runs, effects: capacity.effects },
    caughtClippingAt: clipped.error.path,
    clients, extendedBuildRuns: extended.runs,
    buildViews: built.viewChecks, rejectedBeforeExecution: rejected.error.path, wasmBytes: wasm.length,
  }))
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 3 })
}
