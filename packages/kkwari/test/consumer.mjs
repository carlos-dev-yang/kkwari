// Black box. No imports from the implementation, checkout, or host module tree.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'

const tarball = resolve(process.argv[2] ?? 'dist/framework/kkwari-0.1.0.tgz')
const work = mkdtempSync(join(tmpdir(), 'kkwari outside repo '))
const project = join(work, 'my app')
const dir = (path) => join(project, path)
const read = (path) => readFileSync(dir(path), 'utf8')
const write = (path, value) => writeFileSync(dir(path), value)
const replace = (path, before, after) => {
  const current = read(path)
  assert.ok(current.includes(before), before)
  write(path, current.replace(before, after))
  return () => write(path, current)
}
const json = (path) => JSON.parse(read(path))
const binary = dir('node_modules/.bin/kkwari')
const features = 'engine/features/'
const expected = ['meter', 'stock']
const installed = 'node_modules/kkwari/'
const runs = {}
function digest(folder) {
  const h = createHash('sha256')
  for (const name of readdirSync(dir(folder), { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => join(f.parentPath, f.name))
    .sort())
    h.update(name).update('\0').update(readFileSync(name))
  return h.digest('hex')
}
function run(cmd, args, status = 0) {
  const t = spawnSync(cmd, args, {
    cwd: project,
    encoding: 'utf8',
    timeout: 210000,
    maxBuffer: 8 * 1024 * 1024,
  })
  assert.ifError(t.error)
  assert.equal(t.status, status, [args.join(' '), t.stderr, t.stdout].join('\n').slice(0, 1800))
  return t.stdout
}
function cli(...args) {
  const last = args.at(-1)
  const bad = typeof last === 'object' && last.failure
  if (bad) args.pop()
  const report = JSON.parse(run(binary, [...args, '--json'], bad ? 1 : 0))
  assert.equal(report.ok, !bad, JSON.stringify(report))
  if (bad && bad !== true) assert.equal(report.error?.code, bad, JSON.stringify(report))
  return report
}
const refuses = (failure) => ({ failure })
function install() {
  const file = 'vendor/kkwari-0.1.0.tgz'
  mkdirSync(dir('vendor'))
  cpSync(tarball, dir(file))
  run('npm', [
    'install',
    '--offline',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    '--save-dev',
    './' + file,
  ])
  assert.equal(json('package.json').devDependencies.kkwari, 'file:' + file)
  assert.deepEqual(Object.keys(json('package-lock.json').packages), ['', 'node_modules/kkwari'])
  const p = json(installed + 'package.json')
  assert.equal(p.name, 'kkwari')
  assert.equal(p.private, true)
  assert.equal(p.license, 'MIT')
  assert.equal(Object.keys(p.dependencies ?? {}).length, 0)
  for (const path of [
    'engine/build.rs',
    'engine/features',
    'engine/published',
    'packages/kkwari/test',
    'tests',
    'examples',
    'node_modules',
  ])
    assert(!existsSync(dir(installed + path)), 'Includes ' + path)
}
mkdirSync(project)
try {
  write('package.json', '{"name":"independent-app","private":true,"type":"module"}\n')
  write('Cargo.toml', '[workspace]\nresolver = "3"\nmembers = []\n')
  write('AGENTS.md', 'application rules')
  write('index.html', '<main>Existing UI</main>\n')
  install()
  const packageDigest = digest(installed)
  const before = ['package.json', 'package-lock.json', 'Cargo.toml', 'index.html'].map(read)
  for (const folder of ['tests/fixtures', 'dist']) mkdirSync(dir(folder), { recursive: true })
  for (const path of ['tests/fixtures/reviewed.json', 'dist/site.json']) write(path, 'unrelated application file')
  cli('init')
  assert.equal(read('AGENTS.md'), 'application rules')
  assert.equal(read('engine/AGENTS.md'), read(installed + 'AGENTS.md'))
  assert.match(read('engine/AGENTS.md'), /kkwari context/)
  assert.match(read('engine/build.rs'), /kkwari_compiler::build_app\(/)
  assert.doesNotMatch(read('engine/Cargo.toml'), /^license\s*=/m)
  assert.deepEqual(readdirSync(dir(features)), [])
  cli('init', refuses('PROJECT_EXISTS'))
  cli('check', refuses('NO_MODULES'))
  cli('check', '', refuses('INVALID_ARGUMENT'))
  cli('check', '--case', 'x', '--case', 'y', refuses('INVALID_ARGUMENT'))
  cli('new', '../notahandler', refuses('INVALID_MODULE'))
  cli('new', 'async', refuses('INVALID_MODULE'))
  rmSync(dir(features), { recursive: true })
  cli('new', 'meter')
  assert.equal(json(features + 'meter/contract.json').version, 1)
  assert.equal(existsSync(dir('engine/published/meter.json')), false)
  cli('new', 'meter', refuses('MODULE_EXISTS'))
  write('.kkwari/run.lock', '1')
  cli('check', refuses('PROJECT_BUSY'))
  assert.equal(read('.kkwari/run.lock'), '1')
  rmSync(dir('.kkwari/run.lock'))
  symlinkSync('../tests', dir('.kkwari/target'), 'dir')
  cli('check', refuses('CACHE_CONFLICT'))
  // Only remove the link. Node 24's rmSync can classify it as its target.
  unlinkSync(dir('.kkwari/target'))
  assert.equal(read('tests/fixtures/reviewed.json'), 'unrelated application file')
  const outsider = join(work, 'elsewhere')
  mkdirSync(outsider)
  writeFileSync(join(outsider, 'add.json'), 'file outside the app')
  for (const entry of ['cases/add.json', 'cases', 'contract.json', 'mod.rs']) {
    const place = dir(features + 'meter/' + entry)
    const directory = entry === 'cases'
    renameSync(place, place + '.original')
    symlinkSync(directory ? outsider : join(outsider, 'add.json'), place, directory ? 'dir' : 'file')
    for (const args of [
      ['context', 'meter', '--case', 'add'],
      ['check', 'meter', '--brief'],
    ]) {
      const rejected = cli(...args, refuses('INVALID_SOURCE_PATH'))
      assert.ok(!JSON.stringify(rejected).includes('file outside the app'))
      assert.equal(rejected.error.file, features + 'meter/' + entry)
    }
    unlinkSync(place)
    renameSync(place + '.original', place)
  }
  const c = cli('context', 'meter', '--case', 'add')
  assert.ok(c.sources['cases/add.json'])
  assert.ok(!c.sources['cases/reject.json'])
  assert.match(c.check, /kkwari check meter/)
  assert.equal(c.one, './node_modules/.bin/kkwari check meter --case add --json')
  assert.equal(cli('context', 'meter').one, c.one)
  const view = cli('context', 'meter', '--view', '--case', 'reject')
  assert.equal(view.one, './node_modules/.bin/kkwari check meter --case reject --json')
  const cold = cli('check', 'meter', '--brief')
  assert.equal(cold.cases, 2)
  assert.equal(cold.runs, 2)
  assert.equal(cold.viewChecks, 1)
  runs.coldMs = cold.elapsedMs
  runs.warmMs = cli('check', 'meter', '--brief').elapsedMs
  const unusual = "--draft 'A' & B"
  const copy = features + 'meter/cases/' + unusual + '.json'
  write(copy, read(features + 'meter/cases/reject.json'))
  const selected = cli('context', 'meter', '--case=' + unusual)
  assert.equal(selected.one, undefined)
  assert.deepEqual(selected.oneArgs, ['./node_modules/.bin/kkwari', 'check', 'meter', '--case=' + unusual, '--json'])
  const [exe, ...args] = selected.oneArgs
  assert.deepEqual(JSON.parse(run(exe, args)).reports.map(report => report.file), ['meter/' + unusual])
  unlinkSync(dir(copy))
  cli('new', 'stock', '--api')
  const stock = features + 'stock/cases/reject.json'
  let restore = replace(stock, '"malformed":true', '"malformed":"false"')
  const invalid = cli('check', refuses(true))
  assert.equal(invalid.runs, 0)
  assert.match(invalid.error.path, /steps\[1\].faults.malformed/)
  assert.equal(cli('check', 'meter', '--case', 'add').cases, 1)
  restore()
  const normal = cli('check', '--brief')
  assert.equal(normal.cases, 4)
  assert.equal(normal.runs, 4)
  assert.equal(normal.viewChecks, 2)
  const mod = features + 'meter/mod.rs'
  const source = read(mod)
  write(mod, source + '\nfn now() { let _ = std::time::SystemTime::now(); }\n')
  const forbidden = cli('check', 'meter', refuses('AMBIENT_INPUT'))
  assert.match(forbidden.error.file, /features\/meter\/mod.rs$/)
  write(mod, source)
  // Clearing the counter hides this bug from a check of the final value alone.
  restore = replace(mod, 'self.count += amount;', 'self.count = amount;')
  const overwrite = cli('check', 'meter', refuses('CASE_MISMATCH'))
  assert.deepEqual(overwrite.error, {
    code: 'CASE_MISMATCH',
    file: 'meter/add',
    path: '$.steps[1].expect.meterCount',
    expected: 2,
    actual: 1,
  })
  restore()
  const external = join(work, 'independent suite')
  cli('check', 'meter', '--against', external, refuses('INVALID_SUITE'))
  mkdirSync(external)
  cli('check', 'meter', '--against', external, refuses('EMPTY_SUITE'))
  const control = json(features + 'meter/cases/add.json')
  control.expect.meterCount = 14
  writeFileSync(join(external, 'expected.json'), JSON.stringify(control))
  const independent = cli('check', 'meter', '--against', external, refuses(true))
  assert(independent.reports.some((r) => !r.ok && r.file === 'external/expected.json'))
  assert.deepEqual(independent.error, {
    code: 'CASE_MISMATCH',
    file: 'external/expected.json',
    path: '$.expect.meterCount',
    expected: 14,
    actual: 9,
  })
  const built = cli('build')
  assert.deepEqual(built.modules, expected)
  assert.equal(built.runs, 8)
  assert.equal(built.viewChecks, 4)
  assert.equal(built.entry, 'dist/kkwari/index.mjs')
  const output = 'dist/kkwari'
  const saved = digest(output)
  assert.equal(read(output + '/LICENSE'), read(installed + 'LICENSE'))
  const wasm = readFileSync(dir(output + '/engine.wasm'))
  assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(wasm)), [])
  assert.match(read(output + '/index.d.mts'), /meterCount/)
  assert.match(read(output + '/index.d.mts'), /available/)
  const sdk = await import(pathToFileURL(dir(built.entry)))
  assert.equal(typeof sdk.startKkwari, 'function')
  assert.equal(read('dist/site.json'), 'unrelated application file')
  runs.wasmBytes = wasm.length
  runs.buildMs = built.elapsedMs
  const again = cli('build', '--brief')
  assert.equal(built.changed, true)
  assert.equal(again.changed, false)
  runs.rebuildMs = again.elapsedMs
  assert.equal(digest(output), saved)
  // Reuse the same app for separate internal checks of the installed verifier.
  run(process.execPath, ['--test', fileURLToPath(new URL('../../../tests/installed.mjs', import.meta.url))])
  const stockContract = features + 'stock/contract.json'
  const beforeWrite = read(stockContract)
  const invalidWrite = JSON.parse(beforeWrite)
  invalidWrite.commands[0].access = 'write'
  write(stockContract, JSON.stringify(invalidWrite))
  const denied = cli('build', '--brief', refuses('PUBLIC_WRITE'))
  assert.equal(denied.error.file, stockContract)
  assert.equal(denied.error.path, '$.commands[0].scopes')
  assert.equal(digest(output), saved)
  write(stockContract, beforeWrite)
  restore = replace(mod, 'self.count += amount;', 'self.count += 2 * amount;')
  const wrong = cli('build', refuses(true))
  assert(wrong.reports.some((r) => !r.ok && r.file === 'meter/add'))
  assert.equal(digest(output), saved)
  restore()
  restore = replace(features + 'meter/views.json', '"meterCount"', '"secret"')
  cli('build', refuses(true))
  assert.equal(digest(output), saved)
  restore()
  const input = features + 'meter/cases/add.json'
  restore = replace(input, '"amount":9', '"amount":"9"')
  const bad = cli('build', refuses(true))
  assert.equal(bad.runs, 0)
  assert.match(bad.error.path, /steps\[3\].input.amount/)
  assert.equal(digest(output), saved)
  restore()
  write(output + '/other.txt', 'not generated')
  cli('build', refuses('OUTPUT_CONFLICT'))
  assert.equal(read(output + '/other.txt'), 'not generated')
  rmSync(dir(output + '/other.txt'))
  mkdirSync(dir(output + '/manual'))
  cli('build', refuses('OUTPUT_CONFLICT'))
  rmSync(dir(output + '/manual'), { recursive: true })
  renameSync(dir('dist'), dir('renamed'))
  symlinkSync('renamed', dir('dist'), 'dir')
  cli('build', refuses('OUTPUT_CONFLICT'))
  unlinkSync(dir('dist'))
  renameSync(dir('renamed'), dir('dist'))
  assert.equal(digest(output), saved)
  assert.equal(digest(installed), packageDigest)
  assert.deepEqual(['package.json', 'package-lock.json', 'Cargo.toml', 'index.html'].map(read), before)
  write(
    'ci.mjs',
    `import assert from 'node:assert/strict'
import { check, build } from 'kkwari'
await assert.rejects(build({feature:'meter'}), TypeError)
await assert.rejects(check({case:'add'}), TypeError)
await assert.rejects(check({feature:'meter',case:'add',against:'other'}), TypeError)
await assert.rejects(check({get feature(){throw Error('invoked')}}), TypeError)
await assert.rejects(check({brief:1}), TypeError)
const missed = await check({feature:'missing'})
assert.equal(missed.error.code,'UNKNOWN_MODULE')
const first = await check({ feature:'meter', case:'add' })
assert(first.ok && first.runs===1)
assert.equal((await build()).entry, 'dist/kkwari/index.mjs')
await assert.rejects(import('kkwari/runtime/host.mjs'), { code:'ERR_PACKAGE_PATH_NOT_EXPORTED' })
`,
  )
  run(process.execPath, ['ci.mjs'])
  assert.equal(digest(output), saved)
  rmSync(dir('node_modules'), { recursive: true })
  run('npm', ['ci', '--offline', '--ignore-scripts', '--no-audit', '--no-fund'])
  assert.equal(cli('check', 'stock', '--brief').cases, 2)
  await extension(output, saved, runs)
  relocation()
  console.log(JSON.stringify({ ok: true, node: process.version, ...runs }))
} finally {
  rmSync(work, { recursive: true, force: true })
}

// Reproduce a clone with just the reviewed files, a different absolute
// installation path and an empty npm cache. No CLI resolved via PATH.
function relocation() {
  const moved = join(work, 'relocated app')
  mkdirSync(moved)
  for (const name of ['package.json', 'package-lock.json', 'vendor', 'engine'])
    cpSync(dir(name), join(moved, name), { recursive: true })
  const env = { ...process.env, npm_config_cache: join(moved, 'fresh-cache') }
  const ci = spawnSync('npm', ['ci', '--offline', '--ignore-scripts', '--no-fund', '--no-audit'], {
    cwd: moved,
    env,
    timeout: 30000,
    encoding: 'utf8',
  })
  assert.equal(ci.status, 0, ci.stderr)
  const ctx = spawnSync(join(moved, 'node_modules/.bin/kkwari'), ['context', 'booklet', '--case', 'reject'], {
    cwd: moved,
    env,
    timeout: 10000,
    encoding: 'utf8',
  })
  assert.equal(ctx.status, 0, ctx.stderr)
  assert.match(JSON.parse(ctx.stdout).sources['mod.rs'], /const CAPACITY: u32 = 40;/)
  runs.reinstalled = true
}

async function extension(output, previous, runs) {
  // The consumer brings this feature independently of the installed templates.
  const folder = features + 'booklet/'
  cpSync(new URL('../../../examples/booklet/', import.meta.url), dir(folder), { recursive: true })
  cpSync(new URL('../../../examples/tools.mjs', import.meta.url), dir('tools.mjs'))
  cpSync(new URL('../../../scripts/framework/booklet.mjs', import.meta.url), dir('booklet.mjs'))
  const { compareBooklet } = await import(pathToFileURL(dir('booklet.mjs')))
  const context = cli('context', 'booklet', '--case', 'reject')
  assert.equal(context.one, './node_modules/.bin/kkwari check booklet --case reject --json')
  assert.equal(cli('check', 'booklet', '--brief').viewChecks, 2)
  await compareBooklet(project, 48,
    { plannedPages: 14, sheets: 4, blanks: 2 }, { plannedPages: 48, sheets: 12, blanks: 0 })
  const put = (name, data) => write(folder + name, JSON.stringify(data) + '\n')
  const contract = json(folder + 'contract.json')
  const views = json(folder + 'views.json')
  // A public browser cannot rely on testing only a privileged view.
  put('views.json', [{ ...views[0], scope: 'review' }])
  assert.equal(cli('check', 'booklet', '--brief').cases, 2)
  const absent = cli('build', refuses('MISSING_PUBLIC_VIEW'))
  assert.equal(absent.error.file, folder + 'views.json')
  assert.equal(digest(output), previous)
  // A fully valid, review-only workflow must not become a public browser entry.
  const privateOnly = structuredClone(contract)
  privateOnly.view.grants = ['operator']
  privateOnly.commands[0].scopes = ['review']
  privateOnly.commands[0].grant = 'operator'
  put('contract.json', privateOnly)
  put('views.json', [{ ...views[0], scope: 'review', grants: ['operator'] }])
  const scenarios = ['plan', 'reject'].map((name) => 'cases/' + name + '.json')
  const originals = scenarios.map((name) => json(folder + name))
  scenarios.forEach((name, i) => put(name, { ...originals[i], scope: 'review' }))
  assert.equal(cli('check', 'booklet', '--brief').cases, 2)
  const privateBuild = cli('build', refuses('NO_PUBLIC_ENTRY'))
  assert.equal(privateBuild.error.file, folder + 'contract.json')
  assert.equal(privateBuild.error.path, '$.commands')
  assert.equal(digest(output), previous)
  scenarios.forEach((name, i) => put(name, originals[i]))
  // With the sheet count visible, planned pages would reveal the private blank count.
  contract.view.grants = ['operator']
  for (const column of contract.view.columns) {
    if (['layout.blanks', 'layout.plannedPages'].includes(column.path)) column.grant = 'operator'
  }
  put('contract.json', contract)
  put('views.json', [
    { ...views[0], fields: ['sheets'] },
    { ...views[0], scope: 'review', grants: ['operator'] },
  ])
  const meter = features + 'meter/'
  const restricted = json(meter + 'contract.json')
  restricted.view.grants = ['operator']
  restricted.commands[1].scopes = ['review']
  restricted.commands[1].grant = 'operator'
  write(meter + 'contract.json', JSON.stringify(restricted))
  const history = json(meter + 'cases/add.json')
  history.scope = 'review'
  write(meter + 'cases/add.json', JSON.stringify(history))
  const publicViews = json(meter + 'views.json')
  publicViews[0].actions = ['meter.add']
  write(meter + 'views.json', JSON.stringify(publicViews))
  const first = cli('build', '--brief')
  assert.deepEqual(first.modules, ['booklet', 'meter', 'stock'])
  assert.equal(first.runs, 12)
  assert.equal(first.viewChecks, 8)
  const declarations = read(output + '/index.d.mts')
  assert.match(declarations, /sheets/)
  const privateFields = /plannedPages|blanks|operator|meter\.clear/
  assert.doesNotMatch(declarations, privateFields)
  assert.doesNotMatch(read(output + '/binding.mjs'), privateFields)
  const prior = digest(output)
  write('engine/published/booklet.json', read(folder + 'contract.json'))
  // Removing the whole workflow must not silently narrow a published app.
  renameSync(dir(folder), dir('retired'))
  const missing = cli('build', '--brief', refuses('MISSING_PUBLISHED_MODULE'))
  assert.equal(missing.error.file, folder + 'contract.json')
  assert.match(missing.error.detail, /engine\/published\/booklet\.json/)
  assert.equal(digest(output), prior)
  renameSync(dir('retired'), dir(folder))
  const changed = structuredClone(contract)
  changed.commands[0].input.pages = [1, 60]
  put('contract.json', changed)
  const version = cli('check', 'booklet', '--brief', refuses('VERSION_REQUIRED'))
  assert.match(version.error.path, /input.pages/)
  put('contract.json', contract)
  // Independent requirement first. The old 48-page policy must fail.
  const limitCase = {
    name: 'A binder rated for 40 pages keeps the last valid job',
    scope: 'public',
    steps: [
      { action: 'booklet.plan', input: { pages: 40 } },
      { action: 'booklet.plan', input: { pages: 41 } },
    ],
    expect: {
      phases: ['blank', 'planned', 'declined'],
      code: 'UNAVAILABLE',
      binderLimit: { requested: 41, capacity: 40, reason: 'CAPACITY_EXCEEDED', retryable: false },
      effects: [],
      layout: { plannedPages: 40, sheets: 10, blanks: 0 },
      actions: ['booklet.plan'],
    },
  }
  // Never execute commands from the guides. Compare the documented input
  // with this test's independent expectation, then run it through the CLI.
  const oldRule = 'const CAPACITY: u32 = 48;'
  const newRule = 'const CAPACITY: u32 = 40;'
  const mismatch = '$.expect.binderLimit'
  for (const name of ['booklet.md', 'booklet.ko.md']) {
    const guide = readFileSync(new URL('../../../docs/framework/' + name, import.meta.url), 'utf8')
    const cases = [...guide.matchAll(/```json\r?\n([\s\S]*?)```/g)]
    assert.equal(cases.length, 1, name)
    assert.deepEqual(JSON.parse(cases[0][1]), limitCase, name)
    for (const value of [oldRule, newRule, mismatch]) assert.ok(guide.includes('`' + value + '`'), name + ': ' + value)
  }
  put('cases/reject.json', limitCase)
  const lesson = cli('check', 'booklet', '--case', 'reject', '--brief', refuses('CASE_MISMATCH'))
  assert.equal(lesson.error.path, mismatch)
  assert.deepEqual(lesson.error.expected, limitCase.expect.binderLimit)
  assert.equal(lesson.repro, context.one)
  const red = cli('build', '--brief', refuses(true))
  assert.equal(red.error.file, 'booklet/reject')
  assert.equal(red.error.path, lesson.error.path)
  assert.equal(digest(output), prior)
  replace(folder + 'mod.rs', oldRule, newRule)
  assert.equal(cli('check', 'booklet', '--case', 'reject', '--brief').runs, 1)
  const updated = cli('check', 'booklet', '--brief')
  assert.equal(updated.runs, 2)
  const next = cli('build', '--brief')
  assert.equal(next.wireId, first.wireId)
  assert.equal(next.runs, 12)
  assert.notEqual(next.wasmSha256, first.wasmSha256)
  assert.equal(read(output + '/index.d.mts'), declarations)
  // The private grant still hides both page counts on both public transports.
  await compareBooklet(project, 40, { sheets: 4 }, { sheets: 10 })
  runs.extension = {
    modules: next.modules,
    cases: next.cases,
    comparisons: next.runs,
    viewChecks: next.viewChecks,
    caught: red.error.path,
    modifiedMs: updated.elapsedMs,
    wireUnchanged: true,
    wasmChanged: true,
  }
}
