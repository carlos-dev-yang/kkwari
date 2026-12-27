// Run from the checkout with a packed archive. The temporary app imports only its installation.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { archiveName, version } from '../framework/release.mjs'
import { browserAssets, exercise } from './alternate/browser.mjs'

const archive = process.argv[2]
assert.ok(archive && isAbsolute(archive), 'Pass an absolute path to ' + archiveName)
const app = mkdtempSync(join(tmpdir(), 'kkwari warehouse '))
const path = (name) => join(app, name)
const dist = path('dist/kkwari')
const read = (name) => JSON.parse(readFileSync(path(name)))
const save = (name, value) => writeFileSync(path(name), JSON.stringify(value))
const cli = './node_modules/.bin/kkwari'

function run(command, args, status = 0) {
  const result = spawnSync(command, args, { cwd: app, encoding: 'utf8', timeout: 240000 })
  assert.ifError(result.error)
  assert.equal(result.status, status, [command, ...args].join(' ') + '\n' + result.stderr + result.stdout)
  return result.stdout
}

function setup() {
  save('package.json', { name: 'warehouse', private: true, type: 'module' })
  copyFileSync(archive, path('kkwari.tgz'))
  run('npm', ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', './kkwari.tgz'])
  assert.deepEqual(Object.keys(read('package-lock.json').packages), ['', 'node_modules/kkwari'])
  run(cli, ['init'])
  run(cli, ['new', 'bins', '--api'])
  run(cli, ['new', 'tally'])
  for (const [id, example] of [['bins', 'read'], ['tally', 'add']]) {
    run(cli, ['context', id, '--view', '--case', example])
    const prefix = 'engine/features/' + id + '/'
    const contract = read(prefix + 'contract.json')
    const bins = id === 'bins'
    assert.equal(contract.version, 1)
    contract.view.grants = bins ? ['clerk', 'auditor'] : ['clerk']
    if (bins) {
      contract.view.columns[0].grant = 'auditor'
      contract.view.columns[1].grant = 'clerk'
    }
    const gated = contract.commands.find((cmd) => cmd.action === (bins ? 'bins.read' : 'tally.clear'))
    Object.assign(gated, { grant: 'clerk', scopes: ['propose'] })
    const scenario = prefix + 'cases/' + example + '.json'
    if (bins) {
      // Different from the HTTP service. Shipping the fixture in place of the real read must fail.
      save(scenario, {
        name: 'read', scope: 'propose', steps: [{ action: 'bins.read', input: { itemId: 'bolt' } }],
        expect: {
          phases: ['blank', 'reading', 'ready'], effects: ['bins.read'], actions: ['bins.read'],
          requests: [{ action: 'bins.read', input: { itemId: 'bolt' }, afterMs: 0 }],
          binsItem: { itemId: 'bolt', available: 31 },
        },
      })
      const fixture = prefix + 'fixture.json'
      save(fixture, [...read(fixture), { action: 'bins.read', input: { itemId: 'bolt' }, data: { itemId: 'bolt', available: 31 } }])
    } else save(scenario, { ...read(scenario), scope: 'propose' })
    save(prefix + 'views.json', [bins
      ? { case: 'read', step: 1, scope: 'propose', grants: ['clerk'], fields: ['available'], actions: ['bins.read'] }
      : { case: 'add', step: 1, scope: 'public', grants: [], fields: ['tallyCount'], actions: ['tally.add'] }])
    save(prefix + 'contract.json', contract)
  }
}

function digest() {
  const hash = createHash('sha256')
  const files = readdirSync(dist, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name)).sort()
  for (const file of files) hash.update(file).update('\0').update(readFileSync(file))
  return hash.digest('hex')
}

const manual = { scope: 'propose', grants: ['clerk'] }
const startup = { ...manual, open: 'bins.read', input: { itemId: 'bolt' } }

function configure(bins, effects = '/dock/stored') {
  const host = { version: 1, session: '/dock/access', effects, modules: { bins } }
  // Keep size and mtime unchanged throughout, including the final manual startup.
  const file = path('engine/host.json')
  writeFileSync(file, JSON.stringify(host).padEnd(256))
  utimesSync(file, 1704067200, 1704067200)
}

function verify(stage) {
  const result = JSON.parse(run(cli, [stage, '--brief']))
  assert.equal(result.ok, true)
  assert.deepEqual(result.modules, ['bins', 'tally'])
  assert.deepEqual([result.cases, result.runs, result.viewChecks], stage === 'check' ? [4, 4, 2] : [4, 8, 4])
  return result
}

async function test() {
  setup()
  configure(startup)
  const native = verify('check')
  const first = verify('build')
  assert.equal(read('node_modules/kkwari/package.json').version, version)
  const original = digest()
  const previous = browserAssets(dist)
  const automatic = await exercise(previous)
  const rejected = []
  for (const invalid of [
    { ...startup, grants: ['clerk', 'bogus'] },
    { ...manual, grants: ['auditor'] },
    { ...startup, open: 'tally.add' },
    { ...startup, input: { itemId: 7 } },
  ]) {
    configure(invalid)
    const { ok, error } = JSON.parse(run(cli, ['build', '--brief'], 1))
    assert.equal(ok, false)
    assert.equal(error.file, 'engine/host.json')
    assert.match(error.path, /^\$\.modules\.bins\b/)
    assert.equal(digest(), original)
    rejected.push(error.path)
  }
  configure(manual, '/dock/lookup')
  const next = verify('build')
  assert.equal(next.changed, true)
  assert.notEqual(digest(), original)
  copyFileSync(new URL('./alternate/types.mts', import.meta.url), path('types.mts'))
  const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc')
  run(process.execPath, [tsc, '--noEmit', '--strict', '--noUncheckedIndexedAccess', '--target', 'ES2022',
    '--module', 'NodeNext', 'types.mts'])
  assert.equal(first.wasmSha256, next.wasmSha256)
  const interactive = await exercise(browserAssets(dist), { manual: true, previous })
  // Keep startup and paths identical to the first build. Only the permitted role set changes.
  save('engine/features/bins/views.json', [{
    case: 'read', step: 1, scope: 'propose', grants: ['clerk', 'auditor'],
    fields: ['itemId', 'available'], actions: ['bins.read'],
  }])
  configure({ ...startup, grants: ['clerk', 'auditor'] })
  const wide = verify('build')
  assert.equal(wide.wasmSha256, first.wasmSha256)
  const audited = await exercise(browserAssets(dist), { auditor: true, previous })
  const incompatible = [['INCOMPATIBLE', []], ['INCOMPATIBLE', []]]
  assert.deepEqual([interactive.mixed, audited.mixed], [incompatible, incompatible])
  return {
    ok: true, archiveSha256: createHash('sha256').update(readFileSync(path('kkwari.tgz'))).digest('hex'),
    modules: next.modules, runs: [native.runs, first.runs, next.runs, wide.runs], rejected,
    types: true, automatic, interactive, audited,
  }
}

try {
  console.log(JSON.stringify(await test()))
} catch (error) {
  process.exitCode = 1
  console.log(JSON.stringify({ ok: false, error: error.stack }))
} finally {
  rmSync(app, { recursive: true, force: true, maxRetries: 3 })
}
