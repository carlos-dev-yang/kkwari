// Black-box assembly tests. A local CLI stand-in makes broken outputs easy to
// inject. The integration run uses the actual private archive and Club sources.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync,
  symlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { archiveName as filename, version } from '../framework/release.mjs'

const tool = join(import.meta.dirname, 'isolated.mjs')
const sha = file => createHash('sha256').update(readFileSync(file)).digest('hex')
const manifest = {
  name: 'club-test', private: true, license: 'MIT', type: 'module',
  scripts: { build: 'node setup.mjs && kkwari build --brief' },
  devDependencies: { kkwari: 'file:vendor/' + filename },
}
const setup = [
  "import { execFileSync } from 'node:child_process'",
  "import { cpSync } from 'node:fs'",
  "execFileSync('./node_modules/.bin/kkwari', ['init'])",
  "cpSync('host.json', 'engine/host.json')",
  "cpSync('workflows/meter', 'engine/features/meter', { recursive: true })",
  "cpSync('tests/meter', 'engine/features/meter', { recursive: true })",
  "console.log('setup ran')",
].join('\n')
const worker = 'export function installWorker() {}'
const sessionOnly = worker + "\ninstallWorker({session: () => import('./session.mjs')})\n"
const fake = [
  '#!/usr/bin/env node',
  "import { createHash } from 'node:crypto'",
  "import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'",
  "const cmd = process.argv[2]",
  "if (cmd === 'init') { mkdirSync('engine/features', { recursive:true }); process.exit(0) }",
  "const host = JSON.parse(readFileSync('engine/host.json'))",
  "const modules = ['meter']",
  "const out = {ok:true, cases:1, runs:1, commands:1, modules, viewChecks:1}",
  "if (cmd === 'build') {",
  "  const wasm = Buffer.from([0,97,115,109,1,0,0,0])",
  "  const wasmSha256 = createHash('sha256').update(wasm).digest('hex')",
  "  const wireId = 'tiny-fixture'",
  "  const root = 'dist/kkwari/'",
  "  mkdirSync(root, {recursive:true})",
  "  writeFileSync(root+'binding.mjs', 'export default '+JSON.stringify({host,modules,wasmSha256,wireId}))",
  "  writeFileSync(root+'index.mjs', 'export function startKkwari() {}')",
  "  writeFileSync(root+'index.d.mts', 'export declare function startKkwari(): void')",
  `  writeFileSync(root+'worker.mjs', ${JSON.stringify(sessionOnly)})`,
  "  writeFileSync(root+'session.mjs', 'export {}')",
  "  writeFileSync(root+'LICENSE', readFileSync('node_modules/kkwari/LICENSE'))",
  "  writeFileSync(root+'engine.wasm', wasm)",
  "  Object.assign(out, { runs:2, viewChecks:2, wireId, wasmSha256, wasmBytes:wasm.length,",
  "    entry:root+'index.mjs', types:root+'index.d.mts' })",
  "}",
  "console.log(JSON.stringify(out))",
].join('\n')

function fixture(t) {
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'club 격리 ')))
  t.after(() => rmSync(work, { recursive: true, force: true }))
  const app = join(work, '원본 app')
  const output = join(work, '새 앱')
  const archive = join(work, '설치 파일.tgz')
  const put = (name, source) => {
    const file = join(app, name)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, typeof source === 'string' ? source : JSON.stringify(source))
  }
  put('package.json', manifest)
  put('LICENSE', readFileSync(join(import.meta.dirname, '../../LICENSE'), 'utf8'))
  for (const file of ['README.md', 'README.ko.md', 'workflows/README.md', 'server/acceptance.md', 'web/README.md'])
    put(file, '# Print Club')
  put('.gitignore', 'node_modules/\ndist/')
  put('host.json', { version: 1, session: '/api/session', effects: '/api/effects',
    modules: { meter: { scope: 'review', grants: ['member'] } } })
  put('setup.mjs', setup)
  put('workflows/meter/contract.json', {})
  put('tests/meter/cases/add.json', {})
  put('tests/meter/views.json', [{ case: 'add' }])
  put('workflows/meter/mod.rs', '// Sample')
  put('web/index.html', '<link rel="icon" href="data:,"><script type="module" src="./app.mjs"></script>')
  put('web/app.mjs', "const { startKkwari } = await import('/kkwari/index.mjs')")
  put('server/go.mod', 'module sample.local/club\n\ngo 1.23.0\n')
  put('server/main.go', 'package main\nfunc main() {}\n')
  writeFileSync(archive, 'intentionally not a package')
  const pack = (extra = {}, bin = fake) => {
    const cwd = join(work, 'kit')
    const entry = 'packages/kkwari/bin.mjs'
    const sdk = join(cwd, 'packages/kkwari/sdk')
    mkdirSync(sdk, { recursive: true })
    cpSync(join(app, 'LICENSE'), join(cwd, 'LICENSE'))
    writeFileSync(join(sdk, 'index.mjs'), 'export function startKkwari() {}')
    writeFileSync(join(sdk, 'worker.mjs'), worker)
    writeFileSync(join(sdk, 'session.mjs'), 'export {}')
    writeFileSync(join(cwd, 'package.json'), JSON.stringify({
      name: 'kkwari', version, private: true, license: 'MIT',
      type: 'module', bin: { kkwari: entry }, ...extra,
    }))
    writeFileSync(join(cwd, entry), bin, { mode: 0o755 })
    const [report] = JSON.parse(execFileSync('npm', ['pack', '--offline', '--ignore-scripts', '--json',
      '--pack-destination', work], { cwd, env: { PATH: process.env.PATH, HOME: work } }))
    writeFileSync(archive, readFileSync(join(work, report.filename)))
  }
  const run = (code, destination = output, other = []) => {
    const before = sha(archive)
    const result = spawnSync(process.execPath, [tool, '--app', app, '--archive', archive,
      '--output', destination, ...other], {
      cwd: work, encoding: 'utf8', timeout: 90000,
      env: { ...process.env, NODE_PATH: work, npm_config_registry: 'http://invalid.invalid/',
        CARGO_NET_OFFLINE: 'true', GOPROXY: 'off', GOWORK: join(work, 'missing.work') },
    })
    assert.ifError(result.error)
    assert.equal(result.status, code ? 1 : 0, result.stderr + result.stdout)
    assert.equal(result.stdout.trim().split('\n').length, 1)
    const report = JSON.parse(result.stdout)
    assert.equal(report.ok, !code)
    if (code) assert.equal(report.error.code, code, result.stdout)
    assert.equal(sha(archive), before)
    assert.equal(existsSync(join(app, 'node_modules')), false)
    return report
  }
  return { app, work, output, archive, put, pack, run }
}

test('copy only source, install offline, compare native and web results, keep the new app', t => {
  const { app, work, output, archive, pack, run } = fixture(t)
  pack()
  const report = run()
  assert.equal(report.location, output)
  assert.equal(report.archive.sha256, sha(archive))
  assert.equal(report.check.runs, 1)
  assert.equal(report.build.runs, 2)
  assert.equal(report.build.wasmSha256, sha(join(output, 'dist/kkwari/engine.wasm')))
  assert.equal(sha(join(output, 'vendor', filename)), sha(archive))
  assert.equal(sha(join(output, 'engine/host.json')), sha(join(app, 'host.json')))
  assert.equal(sha(join(output, 'README.ko.md')), sha(join(app, 'README.ko.md')))
  assert.deepEqual(readdirSync(join(output, 'engine/features')), ['meter'])
  assert.equal(sha(join(output, 'engine/features/meter/mod.rs')), sha(join(app, 'workflows/meter/mod.rs')))
  for (const material of ['views.json', 'cases/add.json'])
    assert.equal(sha(join(output, 'engine/features/meter', material)), sha(join(app, 'tests/meter', material)))
  assert.equal(existsSync(join(app, 'package-lock.json')), false)
  const lock = JSON.parse(readFileSync(join(output, 'package-lock.json')))
  assert.deepEqual(Object.keys(lock.packages).sort(), ['', 'node_modules/kkwari'])
  assert.equal(lock.packages['node_modules/kkwari'].resolved, 'file:vendor/' + filename)
  assert.equal(execFileSync(join(output, 'club'), [], { cwd: work }).length, 0)
  const binary = sha(join(output, 'club'))
  run('OUTPUT_CONFLICT')
  assert.equal(sha(join(output, 'club')), binary)
})

test('reject occupied, aliased, overlapping and ambiguous destinations before assembly', t => {
  const { app, output, work, run } = fixture(t)
  mkdirSync(output)
  run('OUTPUT_CONFLICT')
  writeFileSync(join(output, 'keep'), 'unchanged')
  run('OUTPUT_CONFLICT')
  assert.equal(readFileSync(join(output, 'keep'), 'utf8'), 'unchanged')
  const alias = join(work, 'alias')
  symlinkSync(output, alias)
  run('OUTPUT_CONFLICT', alias)
  run('OUTPUT_CONFLICT', join(alias, 'child'))
  run('OUTPUT_CONFLICT', join(app, 'child'))
  run('OUTPUT_CONFLICT', join(import.meta.dirname, 'child'))
  run('INVALID_ARGUMENT', join(work, 'other'), ['--output', output])
  assert.deepEqual(readdirSync(output), ['keep'])
})

test('an outer Cargo profile or toolchain cannot silently change the assembled Wasm', t => {
  const { work, run } = fixture(t)
  const output = join(work, 'other-project/build/club')
  mkdirSync(dirname(output), { recursive: true })
  mkdirSync(join(work, '.cargo'))
  for (const name of ['.cargo/config.toml', '.cargo/config', 'rust-toolchain.toml', 'rust-toolchain']) {
    const file = join(work, name)
    const content = name.startsWith('.cargo/') ? '[profile.release]\nopt-level = 1\n' : 'stable\n'
    writeFileSync(file, content)
    assert.equal(run('AMBIENT_BUILD', output).error.detail, file)
    assert.equal(existsSync(output), false)
    assert.equal(readFileSync(file, 'utf8'), content)
    rmSync(file)
  }
})

test('the app and archive paths cannot redirect the copy through a link', t => {
  const { app, archive, output, work, run } = fixture(t)
  const original = join(work, 'real.tgz')
  renameSync(archive, original)
  symlinkSync(original, archive)
  run('SOURCE_PATH')
  rmSync(archive)
  linkSync(original, archive)
  run('SOURCE_PATH')
  rmSync(original)
  const source = join(work, 'original')
  renameSync(app, source)
  symlinkSync(source, app)
  run('SOURCE_PATH')
  assert.equal(existsSync(output), false)
})

test('defaults work with a standalone copy, local workflow imports and an existing matching lock', t => {
  const { app, work, archive, pack, put, output, run } = fixture(t)
  pack()
  put('tests/meter/fixture.mjs', "import './reply.mjs'")
  put('tests/meter/reply.mjs', 'export {}')
  run()
  const lock = readFileSync(join(output, 'package-lock.json'), 'utf8') + '\n'
  put('package-lock.json', lock)
  const root = join(work, 'clean project')
  const script = join(root, 'scripts/club/isolated.mjs')
  cpSync(tool, script)
  cpSync(app, join(root, 'examples/club'), { recursive: true })
  cpSync(archive, join(root, 'dist/framework', filename))
  const report = JSON.parse(execFileSync(process.execPath, [script], {
    cwd: work, env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: work, GOPROXY: 'off' },
  }))
  assert.equal(report.ok, true)
  assert.equal(dirname(report.location), work)
  assert.equal(readFileSync(join(report.location, 'package-lock.json'), 'utf8'), lock)
  put('package-lock.json', lock.replace('sha512-', 'sha512-BAD'))
  run('LOCK_MISMATCH', join(work, 'stale'))
})

test('links, checked-in artifacts and workspace references never reach npm', t => {
  const { app, output, work, put, run } = fixture(t)
  for (const name of ['dist', 'engine', 'vendor', '.kkwari', 'web/node_modules', 'server/vendor']) {
    const path = join(app, name)
    mkdirSync(path)
    run('SOURCE_PATH')
    rmSync(path, { recursive: true })
  }
  for (const name of ['tests/meter/mod.rs', 'tests/meter/contract.json', 'workflows/meter/views.json']) {
    put(name, 'misplaced')
    run('SOURCE_PATH')
    rmSync(join(app, name))
  }
  for (const create of [symlinkSync, linkSync]) {
    const path = join(app, 'web/alias.mjs')
    create(join(work, '설치 파일.tgz'), path)
    run('SOURCE_PATH')
    rmSync(path)
  }
  symlinkSync(work, join(app, 'server/outside'))
  run('SOURCE_PATH')
  rmSync(join(app, 'server/outside'))
  put('package.json', { ...manifest, dependencies: { external: 'file:../external' } })
  run('APP_MANIFEST')
  put('package.json', { ...manifest, devDependencies: { kkwari: 'file:../other.tgz' } })
  run('APP_MANIFEST')
  put('package.json', { ...manifest, scripts: { build: 'node ../../scripts/framework/pack.mjs' } })
  run('APP_MANIFEST')
  put('package.json', { ...manifest, license: 'UNLICENSED' })
  run('APP_MANIFEST')
  put('package.json', manifest)
  put('tests/meter/fixture.mjs', "import '../../../node/fixtures/common.mjs'")
  run('EXTERNAL_REFERENCE')
  put('tests/meter/fixture.mjs', 'export {}')
  put('server/go.mod', 'module demo\nreplace local => ../../examples/club/server\n')
  run('EXTERNAL_REFERENCE')
  assert.equal(existsSync(output), false)
})

test('parsing reports a file and never executes modules or echoes source text', t => {
  const { put, run, output } = fixture(t)
  // The graph can be larger than a pipe buffer. Resolve the final import
  // without evaluating the module's top-level statements.
  const source = "throw Error('never evaluated')\n" + '// long module\n'.repeat(24000)
  put('web/unlinked.mjs', source + "import './missing.mjs'")
  const missing = run('EXTERNAL_REFERENCE').error
  assert.match(missing.detail, /web\/unlinked\.mjs -> \.\/missing\.mjs/)
  put('web/unlinked.mjs', source + 'const privateSentence = "not valid')
  assert.deepEqual(run('PARSE_FAILED').error, {
    code: 'PARSE_FAILED', kind: 'app', file: 'web/unlinked.mjs', reason: 'SyntaxError',
  })
  assert.equal(existsSync(output), false)
})

test('app imports must resolve in the copy, including unused web modules', t => {
  const { put, run, output } = fixture(t)
  for (const source of [
    "import '../../runtime/app.mjs'", "export {foo} from '../server/other.mjs'",
    "import 'kkwari'", "import './missing.mjs'", "import('/outside.mjs')", "import(path)",
    "import('./missing.mjs')", "import('../' + path)", "new URL('../../app.mjs', import.meta.url)",
    "import '//cdn.example/ui.mjs'", "export * from '\\u002e\\u002e/outside.mjs'",
  ]) {
    put('web/extra.mjs', source)
    run('EXTERNAL_REFERENCE')
  }
  put('web/extra.mjs', "import './app.mjs'")
  put('web/index.html', '<script type="module" src="../../scripts/browser.mjs"></script>')
  run('EXTERNAL_REFERENCE')
  put('web/index.html', '<link rel="stylesheet" href="/missing.css">')
  run('EXTERNAL_REFERENCE')
  put('web/index.html', '<script type="module" src="/app.mjs"></script>')
  put('web/extra.mjs', "import // dynamic\n('../../outside.mjs')")
  run('EXTERNAL_REFERENCE')
  put('web/extra.mjs', 'export {}')
  put('web/index.html', '<script type="module">import "/runtime/host.mjs"</script>')
  run('EXTERNAL_REFERENCE')
  put('web/index.html', '<script type="module" src="/app.mjs"></script>')
  put('setup.mjs', "import '../../scripts/features.mjs'")
  run('EXTERNAL_REFERENCE')
  assert.equal(existsSync(output), false)
})

test('malformed, wrong-version and hooked archives fail before they can run', t => {
  const { pack, output, run, work } = fixture(t)
  run('INVALID_ARCHIVE')
  pack({ version: version + '-mismatch' })
  run('INVALID_ARCHIVE')
  pack({ scripts: { preinstall: 'exit 42' } })
  run('INVALID_ARCHIVE')
  pack({ peerDependencies: { react: '*' }, peerDependenciesMeta: { react: { optional: true } } })
  run('INVALID_ARCHIVE')
  pack({}, fake + "\nimport '../../../scripts/browser.mjs'")
  run('EXTERNAL_REFERENCE')
  mkdirSync(join(work, 'kit/examples'))
  writeFileSync(join(work, 'kit/examples/old.mjs'), 'export {}')
  pack()
  run('INVALID_ARCHIVE')
  assert.equal(existsSync(output), false)
})

test('reject stale inputs, forged comparisons and failed builds without publishing a partial app', t => {
  const { pack, put, output, run } = fixture(t)
  pack()
  put('setup.mjs', setup + "\nimport { writeFileSync } from 'node:fs'\nwriteFileSync('engine/host.json', '{}')")
  run('SOURCE_MISMATCH')
  for (const path of ['tests/meter/cases/add.json', 'engine/features/meter/cases/add.json']) {
    put('setup.mjs', setup + "\nimport { writeFileSync } from 'node:fs'\nwriteFileSync('" + path + "', 'changed')")
    run('SOURCE_MISMATCH')
  }
  put('setup.mjs', setup)
  pack({}, fake.replace('runs:1', 'runs:2'))
  assert.equal(run('RESULT_MISMATCH').error.detail, 'check.runs')
  pack({}, fake.replace('runs:2', 'runs:1'))
  assert.equal(run('RESULT_MISMATCH').error.detail, 'build.runs')
  pack({}, fake.replace("writeFileSync(root+'engine.wasm', wasm)", "writeFileSync(root+'engine.wasm', 'old')"))
  run('RESULT_MISMATCH')
  pack({}, fake.replace('const host =', 'const host = {} //'))
  assert.match(run('RESULT_MISMATCH').error.detail, /binding.host/)
  pack({}, fake.replace("'export {}'", JSON.stringify("import '../../web/app.mjs'")))
  run('EXTERNAL_REFERENCE')
  pack({}, fake.replace('export function startKkwari() {}', 'export function startKkwari() { return 0 }'))
  assert.match(run('RESULT_MISMATCH').error.detail, /index.mjs/)
  // Even a valid local import cannot replace the approved session loader.
  pack({}, fake.replace('session: () =>', 'extra: () =>'))
  assert.match(run('RESULT_MISMATCH').error.detail, /worker.mjs/)
  pack({}, fake.replace('const out =', 'process.exit(7)\nconst out ='))
  run('COMMAND_FAILED')
  assert.equal(existsSync(output), false)
  pack()
  put('server/main.go', 'package main\nnot valid Go')
  assert.match(run('COMMAND_FAILED').error.detail, /go build/)
  assert.equal(existsSync(output), false)
})

test('setup cannot accidentally read files from the parent checkout or leak new artifacts', t => {
  const { pack, put, run, output } = fixture(t)
  pack()
  put('setup.mjs', setup + "\nimport { readFileSync } from 'node:fs'\nreadFileSync('../설치 파일.tgz')")
  run('COMMAND_FAILED')
  put('setup.mjs', setup + "\nimport { mkdirSync } from 'node:fs'\nmkdirSync('client')")
  run('SOURCE_MISMATCH')
  put('setup.mjs', setup + "\nimport { writeFileSync } from 'node:fs'\nwriteFileSync('web/leaked.mjs', 'export {}')")
  run('SOURCE_MISMATCH')
  put('setup.mjs', setup + "\nimport { mkdirSync } from 'node:fs'\nmkdirSync('node_modules/extra')")
  run('INSTALL_MISMATCH')
  assert.equal(existsSync(output), false)
})

test('a failed case keeps its structured first difference and stops before build', t => {
  const { pack, run, output } = fixture(t)
  const error = { code: 'CASE_MISMATCH', file: 'meter/add', path: '$.expect.count', expected: 3, actual: 1 }
  const repro = './node_modules/.bin/kkwari check meter --case add --json'
  const report = JSON.stringify({ ok: false, error, repro })
  const failure = "if(cmd==='check'){ console.log(JSON.stringify(" + report + ")); process.exit(1) }"
  pack({}, fake.replace('const host =', failure + '\nconst host ='))
  assert.deepEqual(run('CASE_MISMATCH').error, { ...error, step: 'kkwari check', repro })
  assert.equal(existsSync(output), false)
})
