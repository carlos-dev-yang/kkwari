// The index is the release candidate. Do not install packages, run a guide,
// or print any file contents (including the synthetic secrets below).
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { audit, readIndex } from './hygiene.mjs'

const files = readIndex()
const inspect = (file, content) => {
  const changed = new Map(files)
  changed.set(file, content)
  return audit(changed, [[file, content]]).issues.filter(issue => issue.file === file)
}

test('the staged guides, example commands and local files pass review', () => {
  assert.deepEqual(audit(files).issues, [])
})

function temporaryRepo(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'kkwari-index-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const env = { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1' }
  const git = (args, input) => execFileSync('git', args, { cwd, env, input, encoding: 'utf8' })
  git(['init', '--quiet', '--template='])
  return { cwd, git }
}

test('read staged contents even after a working-tree file changes', t => {
  const { cwd, git } = temporaryRepo(t)
  const guide = join(cwd, 'guide.md')
  writeFileSync(guide, 'staged')
  git(['add', 'guide.md'])
  writeFileSync(guide, 'working tree')
  assert.equal(readIndex(cwd).get('guide.md'), 'staged')
  symlinkSync('guide.md', join(cwd, 'alias.md'))
  git(['add', 'alias.md'])
  assert.throws(() => readIndex(cwd), /regular/)
})

test('avoid adding build caches, local settings and demo data in the first place', t => {
  const { cwd, git } = temporaryRepo(t)
  writeFileSync(join(cwd, '.gitignore'), files.get('.gitignore'))
  const paths = ['.env', 'examples/club/.env.local', '.npmrc', 'examples/standalone/.kkwari/run.lock',
    'examples/renderers/node_modules/vue/index.js', 'engine/target/debug/build', 'examples/renderers/dist/app.mjs',
    '.relay/client-data/store.json', 'examples/client-kit/store.json.gallery', 'examples/club/club.json',
    'studio.sqlite-wal', 'store.json']
  const sources = ['examples/club/host.json', 'engine/Cargo.lock', 'engine/features/market/cases/order.json']
  const ignored = git(['check-ignore', '--no-index', '--stdin'], [...paths, ...sources].join('\n') + '\n')
  assert.deepEqual(ignored.trimEnd().split('\n'), paths)
})

test('even forced additions of generated data and credential files fail', () => {
  for (const file of ['examples/club/club.json', 'examples/client-kit/store.json.gallery', 'examples/x/.npmrc',
    'client/.env.staging', 'examples/club/.kkwari/run.lock', 'node_modules/pkg/index.mjs', 'docs/demo.sqlite-wal'])
    assert.ok(inspect(file, '{}').some(issue => issue.code === 'LOCAL_FILE'), file)
})

test('only location and category survive a diagnostic', () => {
  const file = 'examples/club/web/app.mjs'
  const content = [
    '// sample',
    'npm_' + 'x'.repeat(36),
    'sk-' + 'x'.repeat(46),
    'xoxb-' + '1'.repeat(24),
    '/ho' + 'me/reviewer/repository',
    'C:\\Us' + 'ers\\reviewer\\repository',
    'https:/' + '/someone:password@service.invalid/x',
  ].join('\n')
  assert.deepEqual(inspect(file, content), ['TOKEN', 'TOKEN', 'TOKEN', 'LOCAL_PATH', 'LOCAL_PATH', 'CREDENTIAL_URL']
    .map((code, index) => ({ file, line: index + 2, code })))
})

test('public guides use the installed CLI, staged archive and available scripts', () => {
  const file = 'examples/standalone/README.md'
  for (const [text, code] of [
    ['./kkwari check meter --brief', 'LAB_CLI'],
    ['./relay check', 'LEGACY_API'],
    ['import { startRelay }', 'LEGACY_API'],
    ['npm run build:missing', 'UNKNOWN_SCRIPT'],
    ['npm test', 'UNKNOWN_SCRIPT'],
    ['node examples/standalone/test/Browser.mjs', 'UNKNOWN_ENTRY'],
    ['npm install ./kkwari-0.0.0.tgz', 'ARCHIVE_VERSION'],
  ]) assert.ok(inspect(file, files.get(file) + '\n' + text).some(issue => issue.code === code), code)
})

test('only the first inline npm command in an explicit checkout note belongs to the root', () => {
  for (const [suffix, note] of [['.md', '**Development checkout only**'], ['.ko.md', '**개발 저장소 전용**']]) {
    const page = 'examples/renderers/README' + suffix
    const command = '`npm run test:framework:web`'
    const annotated = note + ' · ' + command
    assert.deepEqual(inspect(page, annotated + ' and `npm run build`'), [])
    const failures = [
      command, 'npm run test:framework:web', note + ' · npm run test:framework:web',
      'Text ' + annotated, annotated + ' and ' + command, annotated + '\n' + command,
      note + ' · `npm run test:framework:typo`', note + ' · `npm run test:framework:web && npm run build`',
    ]
    for (const content of failures)
      assert.deepEqual(inspect(page, content), [{ file: page, line: content.split('\n').length, code: 'UNKNOWN_SCRIPT' }])
  }
})

test('checkout notes check root scripts even when the app defines the same name', () => {
  const changed = new Map(files)
  const root = JSON.parse(files.get('package.json'))
  delete root.scripts.build
  changed.set('package.json', JSON.stringify(root))
  const page = 'examples/renderers/README.md'
  const text = '**Development checkout only** · `npm run build`\nnpm run build'
  assert.deepEqual(audit(changed, [[page, text]]).issues, [{ file: page, line: 1, code: 'UNKNOWN_SCRIPT' }])
})

test('preserve protocol identifiers and historical commands', () => {
  assert.deepEqual(inspect('engine/features/store/cases/store.json', '{}'), [])
  assert.deepEqual(inspect('docs/kkwari/history/README.md', './relay check\nkkwari-0.0.0.tgz'), [])
  assert.deepEqual(inspect('examples/gallery/kkwari_stream.py', 'PROTOCOL = "relay.stream/2"'), [])
  const file = 'packages/kkwari/HOST.md'
  assert.deepEqual(inspect(file, files.get(file) + "\nimport { startKkwari } from './kkwari/index.mjs'"), [])
})

test('both example indexes keep the independent app and the native lab discoverable', () => {
  for (const suffix of ['.md', '.ko.md']) {
    const file = 'examples/README' + suffix
    for (const sample of ['club', 'renderers', 'standalone', 'quickstart', 'order']) {
      const changed = files.get(file).replaceAll('](' + sample + '/README' + suffix + ')', '](README.md)')
      assert.ok(inspect(file, changed).some(issue => issue.code === 'MISSING_EXAMPLE'), sample)
    }
  }
})

test('a lab file cannot enter the npm archive by editing its allowlist', () => {
  const list = 'scripts/framework/files.txt'
  for (const row of ['examples/club web.mjs', 'engine/features/new mod.rs', 'evidence results.json',
    'tests/acceptance/vote one-left.json', 'packages/kkwari/test consumer.mjs']) {
    const issues = inspect(list, files.get(list) + '\n' + row)
    assert.ok(issues.some(issue => issue.code === 'LAB_PACKAGE_INPUT'), row)
  }
})

test('the lab build script cannot fill in for a missing example build', () => {
  const changed = new Map(files)
  const manifest = 'examples/club/package.json'
  const club = JSON.parse(files.get(manifest))
  delete club.scripts.build
  changed.set(manifest, JSON.stringify(club))
  const page = 'examples/club/README.md'
  const issues = audit(changed, [[page, files.get(page)]]).issues
  assert.ok(issues.some(({ file, code }) => file === page && code === 'UNKNOWN_SCRIPT'))
})
