// Independent packaging fixture, with no Git checkout, npm ci or lab build.
// Entry points throw if verification tries to execute the package.
import assert from 'node:assert/strict'
import { spawnSync, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync,
  renameSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'

const project = resolve(import.meta.dirname, '../..')
const archive = 'kkwari-0.4.0.tgz'
const owner = '.' + archive + '.owner'
const manifest = {
  name: 'kkwari', version: '0.4.0', type: 'module', private: true, license: 'MIT', author: 'kkwari contributors',
  bin: { kkwari: 'packages/kkwari/bin.mjs' },
  exports: {
    '.': { types: './packages/kkwari/api.d.mts', node: './packages/kkwari/api.mjs' },
    './react': { types: './adapters/react.d.mts', default: './adapters/react.mjs' },
    './vue': { types: './adapters/vue.d.mts', default: './adapters/vue.mjs' },
  },
}
const extras = [
  'engine/features/market/mod.rs', 'engine/published/booking.json', 'backend/folio/main.go',
  'packages/kkwari/test/run.mjs', 'packages/kkwari/unreviewed.mjs', 'packages/kkwari/sdk/extra.mjs',
  'engine/compiler/extra.rs', 'runtime/unlisted.mjs', 'scripts/template/surprise.json',
  'examples/folio/example.mjs', 'tests/acceptance/private.json', 'evidence/result.json',
  'node_modules/not-a-dependency/index.mjs', 'web/index.html', 'packages/kkwari/.npmrc',
]
const digest = bytes => createHash('sha256').update(bytes).digest('hex')

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kkwari npm fixture-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = name => join(root, name)
  const put = (name, data) => {
    mkdirSync(dirname(path(name)), { recursive: true })
    writeFileSync(path(name), data)
  }
  for (const name of [
    'LICENSE', 'packages/kkwari/AGENTS.md', 'Cargo.lock', 'engine/Cargo.toml', 'engine/build.rs', 'engine/src', 'engine/compiler',
    'node', 'runtime', 'adapters', 'backend/router.mjs', 'backend/common.mjs', 'backend/records.mjs',
    'scripts/framework', 'scripts/template', 'scripts/template-api', 'scripts/wasm-build.mjs',
  ]) cpSync(join(project, name), path(name), { recursive: true })
  put('package.json', '{"name":"lab","scripts":{"prepare":"exit 44"}}')
  put('README.md', 'lab only')
  put('README.ko.md', '실험실 전용')
  for (const name of extras) put(name, 'not a public entry')
  put('scripts/features.mjs', 'export {}')
  put('scripts/client/projection.mjs', 'export {}')
  put('adapters/controller.d.mts', 'export interface Reader {}')
  for (const ui of ['react', 'vue'])
    put('adapters/' + ui + '.d.mts', "import type { Reader } from './controller.mjs'")
  put('packages/kkwari/manifest.json', JSON.stringify(manifest))
  put('packages/kkwari/README.md', 'Private review [한국어](README.ko.md)')
  put('packages/kkwari/README.ko.md', '비공개 검토 [English](README.md)')
  put('packages/kkwari/HOST.md', '[한국어](HOST.ko.md)')
  put('packages/kkwari/HOST.ko.md', '[English](HOST.md)')
  put('packages/kkwari/api.d.mts', 'export {}')
  for (const id of ['api', 'project', 'web', 'types', 'cargo', 'host', 'headless', 'reads', 'sdk/flows', 'sdk/options', 'sdk/page', 'sdk/session', 'sdk/streams', 'sdk/reads'])
    put('packages/kkwari/' + id + '.mjs', "throw Error('do not evaluate')")
  put('packages/kkwari/sdk/index.mjs', "import './binding.mjs'; import './options.mjs'; import './adapters/realtime.mjs'")
  put('packages/kkwari/sdk/worker.mjs', "import './runtime/wasm.mjs'")
  put('packages/kkwari/bin.mjs', "#!/usr/bin/env node\nthrow Error('do not execute')\n")
  const run = (env = {}) => spawnSync(process.execPath, ['scripts/framework/pack.mjs'], {
    cwd: root, encoding: 'utf8', timeout: 30000,
    env: { ...process.env, npm_config_dry_run: 'true', ...env },
  })
  return { root, path, put, run, file: path('dist/framework/' + archive) }
}

test('refuse incomplete terms and a missing installed authoring guide', t => {
  const { path, put, run } = fixture(t)
  put('LICENSE', 'MIT License\n')
  const result = run()
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /license terms/i)
  put('LICENSE', readFileSync(join(project, 'LICENSE')))
  rmSync(path('packages/kkwari/AGENTS.md'))
  assert.notEqual(run().status, 0)
})

test('npm pack in the source subdirectory cannot create a partial kkwari tarball', t => {
  const output = mkdtempSync(join(tmpdir(), 'kkwari-direct-pack-'))
  t.after(() => rmSync(output, { recursive: true, force: true }))
  const source = join(project, 'packages/kkwari')
  // Even with the lab root's lifecycle guards disabled, the sources alone
  // cannot claim the framework's package name and version.
  const attempt = spawnSync('npm', [
    'pack', '--offline', '--ignore-scripts', '--json', '--pack-destination', output,
  ], {
    cwd: source, encoding: 'utf8', timeout: 30000,
    env: { PATH: process.env.PATH, HOME: output, npm_config_cache: join(output, 'cache') },
  })
  assert.ifError(attempt.error)
  assert.notEqual(attempt.status, 0)
  assert.match(attempt.stdout + attempt.stderr, /ENOENT/)
  assert.match(attempt.stdout + attempt.stderr, /packages\/kkwari\/package\.json/)
  assert.equal(existsSync(join(output, archive)), false)
  assert.equal(existsSync(join(source, 'package.json')), false)
  assert.equal(JSON.parse(readFileSync(join(source, 'manifest.json'))).name, 'kkwari')
})

test('do not claim or replace an unrelated tarball at the generated path', t => {
  const { run, file, path, put } = fixture(t)
  put('dist/framework/' + archive, 'kept by the user')
  const attempt = run()
  assert.notEqual(attempt.status, 0)
  assert.match(attempt.stderr, /OUTPUT_CONFLICT/)
  assert.equal(readFileSync(file, 'utf8'), 'kept by the user')
  assert.equal(existsSync(path('dist/framework/' + owner)), false)
})

test('real npm archive contains only the reviewed inputs and is reproducible', t => {
  const { run, file, path, put, root } = fixture(t)
  const first = run()
  assert.equal(first.status, 0, first.stderr)
  const result = JSON.parse(first.stdout)
  assert.equal(result.ok, true)
  assert.equal(result.reviewOnly, true)
  assert.equal(result.release, 'blocked')
  assert.equal(resolve(root, result.file), file)
  const bytes = readFileSync(file)
  assert.equal(result.sha256, digest(bytes))
  assert.equal(result.bytes, bytes.length)
  const receipt = path('dist/framework/' + owner)
  assert.equal(readFileSync(receipt, 'utf8'), 'kkwari.pack/1 ' + digest(bytes) + '\n')
  const files = result.inventory
  const names = execFileSync('tar', ['-tzf', file], { encoding: 'utf8' }).trimEnd().split('\n')
  assert.deepEqual(names.sort(), files.map(item => 'package/' + item.path).sort())
  assert.equal(new Set(names).size, names.length)
  for (const name of [
    'package.json', 'LICENSE', 'AGENTS.md', 'README.md', 'README.ko.md', 'HOST.md', 'HOST.ko.md', 'engine/compiler/keywords.txt', 'Cargo.lock',
    'engine/src/guard/shape.rs', 'node/lines.mjs', 'adapters/intents.mjs', 'adapters/vue.d.mts',
    'adapters/react.mjs', 'adapters/controller.d.mts', 'adapters/realtime.mjs',
    'adapters/stream-codec.mjs', 'packages/kkwari/bin.mjs',
    'packages/kkwari/sdk/options.mjs', 'packages/kkwari/sdk/page.mjs', 'packages/kkwari/sdk/worker.mjs',
    'packages/kkwari/api.d.mts', 'runtime/operation.mjs', 'packages/kkwari/host.mjs', 'packages/kkwari/headless.mjs',
    'packages/kkwari/sdk/flows.mjs', 'adapters/recovery.mjs',
    'packages/kkwari/sdk/session.mjs', 'packages/kkwari/sdk/streams.mjs',
    'packages/kkwari/reads.mjs', 'packages/kkwari/sdk/reads.mjs',
    'scripts/template/cases/add.json', 'scripts/template-api/cases/reject.json',
  ]) assert.ok(names.includes('package/' + name), name)
  for (const name of [...extras, 'adapters/kkwari-stream.mjs', 'adapters/kkwari-stream.d.mts',
    'scripts/wasm-build.mjs', 'runtime/store.mjs', 'manifest.json', 'packages/kkwari/manifest.json',
    'packages/kkwari/package.json',
    'packages/kkwari/README.md', 'scripts/framework/pack.mjs'])
    assert.ok(!names.includes('package/' + name), name)
  execFileSync('tar', ['-xzf', file, '-C', root])
  for (const item of files) {
    const origin = {
      'package.json': 'packages/kkwari/manifest.json',
      'README.md': 'packages/kkwari/README.md',
      'AGENTS.md': 'packages/kkwari/AGENTS.md',
      'README.ko.md': 'packages/kkwari/README.ko.md',
      'HOST.md': 'packages/kkwari/HOST.md',
      'HOST.ko.md': 'packages/kkwari/HOST.ko.md',
    }[item.path] ?? item.path
    assert.equal(item.source, origin)
    const extracted = path('package/' + item.path)
    const content = readFileSync(extracted)
    assert.deepEqual(content, readFileSync(path(origin)), item.path)
    assert.equal(item.sha256, digest(content))
    assert.equal(item.bytes, content.length)
    assert.equal(item.mode, item.path === manifest.bin.kkwari ? 0o755 : 0o644)
    assert.equal(Boolean(statSync(extracted).mode & 0o111), item.path === manifest.bin.kkwari)
  }
  put('packages/kkwari/sdk/new.mjs', 'ignored')
  assert.equal(run().status, 0)
  assert.deepEqual(readFileSync(file), bytes)
  assert.deepEqual(readdirSync(path('dist/framework')).sort(), [owner, archive])
})

test('copied and moved tarballs stay untouched during regeneration, edits block replacement', t => {
  const { run, file, path, put } = fixture(t)
  const receipt = path('dist/framework/' + owner)
  const conflict = () => {
    const attempt = run()
    assert.notEqual(attempt.status, 0)
    assert.match(attempt.stderr, /OUTPUT_CONFLICT/)
  }
  const pack = () => {
    const attempt = run()
    assert.equal(attempt.status, 0, attempt.stderr)
    const bytes = readFileSync(file)
    assert.equal(readFileSync(receipt, 'utf8'), 'kkwari.pack/1 ' + digest(bytes) + '\n')
    return bytes
  }
  const first = pack()
  cpSync(file, path('copied.tgz'))
  put('packages/kkwari/README.md', 'updated package')
  const second = pack()
  assert.notEqual(digest(second), digest(first))
  assert.deepEqual(readFileSync(path('copied.tgz')), first)
  renameSync(file, path('moved.tgz'))
  assert.deepEqual(pack(), second)
  put('dist/framework/' + archive, 'edited outside the packer')
  const priorOwner = readFileSync(receipt)
  conflict()
  assert.equal(readFileSync(file, 'utf8'), 'edited outside the packer')
  assert.deepEqual(readFileSync(receipt), priorOwner)
  assert.deepEqual(readFileSync(path('moved.tgz')), second)
  rmSync(file)
  writeFileSync(receipt, 'unrelated notes')
  conflict()
  assert.equal(readFileSync(receipt, 'utf8'), 'unrelated notes')
  assert.equal(existsSync(file), false)
  rmSync(receipt)
  symlinkSync(path('moved.tgz'), receipt)
  conflict()
  assert.equal(existsSync(file), false)
  assert.deepEqual(readFileSync(path('moved.tgz')), second)
})

test('deny public, hooked, incomplete or dependency-bearing packages before installation', t => {
  const { put, run, file } = fixture(t)
  for (const [bad, cause] of [
    [{ private: false }, /private/], [{ license: 'UNLICENSED' }, /license/],
    [{ dependencies: { react: 'latest' } }, /dependencies/],
    [{ optionalDependencies: { vue: 'latest' } }, /optionalDependencies/],
    [{ peerDependencies: { react: '*' }, peerDependenciesMeta: { react: { optional: true } } }, /peerDependencies/],
    [{ peerDependenciesMeta: { vue: { optional: true } } }, /peerDependenciesMeta/],
    [{ peerDependencies: { vue: '^3.3.0' } }, /peerDependencies/],
    [{ scripts: { prepare: 'exit 44' } }, /scripts/],
    [{ scripts: { postinstall: 'exit 45' } }, /scripts/],
    [{ exports: { ...manifest.exports, './vue': './not-shipped.mjs' } }, /not-shipped/],
    [{ exports: { ...manifest.exports, './internal': './runtime/host.mjs' } }, /exports/],
    [{ bin: { kkwari: '../outside.mjs' } }, /bin/],
  ]) {
    put('packages/kkwari/manifest.json', JSON.stringify({ ...manifest, ...bad }))
    const attempt = run()
    assert.notEqual(attempt.status, 0)
    assert.match(attempt.stderr, cause)
    assert.equal(existsSync(file), false)
  }
})

test('missing modules, path aliases, npm failures and an incomplete tar keep the prior archive', t => {
  const { put, run, file, path } = fixture(t)
  const fail = (reason, env) => {
    const attempt = run(env)
    assert.notEqual(attempt.status, 0)
    assert.match(attempt.stderr, reason)
    assert.equal(readFileSync(file, 'utf8'), 'previous')
  }
  put('dist/framework/' + archive, 'previous')
  const required = 'runtime/operation.mjs'
  const original = readFileSync(path(required))
  rmSync(path(required))
  fail(/operation\.mjs/)
  symlinkSync(path('README.md'), path(required))
  fail(/operation\.mjs/)
  rmSync(path(required))
  put(required, original)
  put('packages/kkwari/README.md', '[Missing](../docs/unshipped.md)')
  fail(/unshipped/)
  put('packages/kkwari/README.md', 'Private review')
  put('packages/kkwari/api.d.mts', "import type { Reader } from './missing.mjs'")
  fail(/missing\.mjs/)
  put('packages/kkwari/HOST.md', '[한국어](HOST.ko.md)')
  put('packages/kkwari/HOST.ko.md', '[English](HOST.md)')
  put('packages/kkwari/api.d.mts', 'export {}')
  put('packages/kkwari/api.mjs', "import './absent.mjs'")
  fail(/absent\.mjs/)
  put('packages/kkwari/api.mjs', 'export {}')
  put('packages/kkwari/sdk/worker.mjs', "import './runtime/absent.mjs'")
  fail(/runtime\/absent\.mjs/)
  put('packages/kkwari/sdk/worker.mjs', "import './adapters/not-present.mjs'")
  fail(/adapters\/not-present\.mjs/)
  put('packages/kkwari/sdk/worker.mjs', "import './runtime/wasm.mjs'")
  fail(/npm/, { PATH: path('missing-tools') })
  put('packages/kkwari/manifest.json', JSON.stringify({
    ...manifest, exports: { ...manifest.exports, './react': manifest.exports['./vue'] },
  }))
  fail(/kkwari\/react/)
  put('packages/kkwari/manifest.json', JSON.stringify({ ...manifest, files: ['packages/kkwari'] }))
  fail(/files|archive/)
})

test('check installed bytes and the CLI before touching existing outputs', t => {
  const { path, put, run, file } = fixture(t)
  put('dist/framework/' + archive, 'previous')
  for (const [change, diagnostic] of [
    ['echo different > node_modules/kkwari/runtime/operation.mjs', /runtime\/operation\.mjs/],
    ['chmod -x node_modules/kkwari/packages/kkwari/bin.mjs', /Executable bit/],
  ]) {
    // Real npm, followed by an independent installation fault in the scratch app.
    put('tools/npm', [
      '#!/bin/sh', 'set -eu', 'export PATH="${PATH#*:}"', 'npm "$@"',
      'if [ "$1" = install ]; then', '  ' + change, 'fi', '',
    ].join('\n'))
    chmodSync(path('tools/npm'), 0o755)
    const attempt = run({ PATH: path('tools') + ':' + process.env.PATH })
    assert.notEqual(attempt.status, 0)
    assert.match(attempt.stderr, diagnostic)
    assert.equal(readFileSync(file, 'utf8'), 'previous')
  }
  rmSync(file)
  symlinkSync(path('README.md'), file)
  const attempt = run()
  assert.notEqual(attempt.status, 0)
  assert.match(attempt.stderr, /ordinary output file/)
  assert.equal(readFileSync(file, 'utf8'), 'lab only')
})

test('the documented app uses a local file and only the installed CLI', () => {
  const guide = readFileSync(join(project, 'docs/open-source/README.md'), 'utf8')
    .split('## 기본 npm 패키지 만들기와 설치\n')[1].split('\n## ')[0]
  function check(source) {
    const commands = [...source.matchAll(/```sh\n([\s\S]+?)\n```/g)].map(match => match[1]).join('\n')
    execFileSync('sh', ['-n'], { input: commands })
    assert.ok(commands.includes('node scripts/framework/pack.mjs && archive="$PWD/dist/framework/kkwari-0.4.0.tgz"'))
    assert.match(commands, /^\s*npm install --save-dev --offline --ignore-scripts --no-audit --no-fund "\$archive"$/m)
    const cli = [...commands.matchAll(/^\s*\.\/node_modules\/\.bin\/kkwari (.+)$/gm)]
    assert.deepEqual(cli.map(match => match[1]), [
      'init', 'new meter', 'new stock --api', 'context meter --case add',
      'check meter --brief', 'check --brief', 'build',
    ])
  }
  check(guide)
  assert.throws(() => check(guide.replace('"$archive"', 'kkwari')))
  assert.throws(() => check(guide.replace('./node_modules/.bin/kkwari init', './kkwari init')))
})
