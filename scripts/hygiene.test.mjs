import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { version } from './framework/release.mjs'
import { audit, readIndex, workingTree } from './hygiene.mjs'

const files = workingTree()
const inspect = (file, content) => {
  const changed = new Map(files)
  changed.set(file, content)
  return audit(changed, [[file, content]]).issues.filter(issue => issue.file === file)
}

test('the guides, example commands and local files pass review', () => {
  assert.deepEqual(audit(files).issues, [])
})

test('the workspace, installer and sample apps share one release', () => {
  const lock = JSON.parse(files.get('package-lock.json'))
  assert.equal(lock.version, version)
  assert.equal(lock.packages[''].version, version)
  for (const [path, text] of files) {
    if (path === 'packages/kkwari/manifest.json' || /^(?:examples\/[^/]+\/)?package\.json$/.test(path))
      assert.equal(JSON.parse(text).version, version, path)
  }
})

test('starter and example workflows, host and read settings start at version 1', () => {
  for (const [path, text] of files) {
    if (/^(?:scripts\/template(?:-api)?|examples\/.+)\/(?:contract|host|reads)\.json$/.test(path))
      assert.equal(JSON.parse(text).version, 1, path)
  }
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
  assert.equal(workingTree(cwd).get('guide.md'), 'working tree')
  writeFileSync(join(cwd, 'new.md'), 'new')
  assert.equal(workingTree(cwd).get('new.md'), 'new')
  symlinkSync('guide.md', join(cwd, 'alias.md'))
  assert.throws(() => workingTree(cwd), /regular/)
  git(['add', 'alias.md'])
  assert.throws(() => readIndex(cwd), /regular/)
})

// Check both binary defaults (go run / go build) and the paths passed by npm scripts.
const privateFiles = [
  'docs/screens/controller/before-390.png', 'local.tgz', 'public/files.zip', 'docs/old.tar.gz',
  '.env', 'examples/club/.env.local', 'examples/x/.npmrc', '.netrc', 'private/server.key', 'dev.p12', 'client.pfx',
  'scripts/__pycache__/check.pyc', 'scripts/check.pyc',
  'examples/standalone/.kkwari/run.lock', 'examples/standalone/.kkwari-init-1/marker', '.relay/client-data/store.json',
  'examples/renderers/node_modules/vue/index.js', 'engine/target/debug/build',
  'examples/renderers/dist/app.mjs', 'playwright/.auth/account.json', 'tests/browser/session.har',
  'playwright-report/index.html', 'test-results/run/trace.zip', 'local.sqlite-wal',
  'examples/club/.club-456.tmp', 'examples/club/vendor/package.tgz', 'examples/club/package-lock.json',
  'examples/club/engine/Cargo.lock', 'examples/club/club', 'examples/club/server/server',
  ...['club.json', 'examples/club/club.json', 'club-data.json', 'examples/club/club-data.json',
    'examples/club/server/club-data.json'].flatMap(name => [name, name + '.lock']),
]
const sources = [
  'examples/club/host.json', 'engine/Cargo.lock', 'engine/features/market/cases/order.json',
  'engine/features/store/cases/store.json', 'examples/club/server/main.go',
  'package-lock.json', 'examples/club/workflows/gallery/contract.json',
]

function withIgnores(t) {
  const repo = temporaryRepo(t)
  writeFileSync(join(repo.cwd, '.gitignore'), files.get('.gitignore'))
  return repo
}

test('avoid adding build caches, local settings and demo data in the first place', t => {
  const { git } = withIgnores(t)
  const ignored = git(['check-ignore', '--no-index', '--stdin'], [...privateFiles, ...sources].join('\n') + '\n')
  assert.deepEqual(ignored.trimEnd().split('\n'), privateFiles)
})

test('reject local files even when forcibly staged beside source', t => {
  const { cwd, git } = withIgnores(t)
  const paths = [...privateFiles, ...sources]
  for (const path of paths) {
    const dest = join(cwd, path)
    mkdirSync(dirname(dest), { recursive: true })
    writeFileSync(dest, path.endsWith('.pfx') ? Buffer.from([0, 1]) : '{}')
  }
  git(['add', '--force', '--', ...paths])
  const staged = readIndex(cwd)
  assert.deepEqual([...staged.keys()].sort(), paths.sort())
  const failures = audit(files, staged).issues
  assert.deepEqual(failures, [...privateFiles].sort().map(file => ({ file, line: 1, code: 'LOCAL_FILE' })))
})

test('only location and category survive a diagnostic', () => {
  const file = 'examples/club/web/app.mjs'
  const content = [
    '// sample',
    'npm_' + 'x'.repeat(36),
    'sk-' + 'x'.repeat(46),
    'AKIA' + 'X'.repeat(16),
    'xoxb-' + '1'.repeat(24),
    '/ho' + 'me/reviewer/repository',
    'C:\\Us' + 'ers\\reviewer\\repository',
    'https:/' + '/someone:password@service.invalid/x',
  ].join('\n')
  assert.deepEqual(inspect(file, content), ['TOKEN', 'TOKEN', 'TOKEN', 'TOKEN', 'LOCAL_PATH', 'LOCAL_PATH', 'CREDENTIAL_URL']
    .map((code, index) => ({ file, line: index + 2, code })))
})

test('public guides use the installed CLI, staged archive and available scripts', () => {
  const file = 'examples/standalone/README.md'
  for (const [text, code] of [
    ['./kkwari check meter --brief', 'UNINSTALLED_CLI'],
    ['[missing](missing.md)', 'MISSING_LINK'],
    ['npm run build:missing', 'UNKNOWN_SCRIPT'],
    ['npm test', 'UNKNOWN_SCRIPT'],
    ['node examples/standalone/test/Browser.mjs', 'UNKNOWN_ENTRY'],
    ['npm install ./kkwari-0.0.0.tgz', 'ARCHIVE_VERSION'],
  ]) assert.ok(inspect(file, files.get(file) + '\n' + text).some(issue => issue.code === code), code)
})

test('both example indexes keep the local examples discoverable', () => {
  for (const suffix of ['.md', '.ko.md']) {
    const file = 'examples/README' + suffix
    for (const sample of ['club', 'renderers', 'standalone', 'booking']) {
      const changed = files.get(file).replaceAll('](' + sample + '/README' + suffix + ')', '](README.md)')
      assert.ok(inspect(file, changed).some(issue => issue.code === 'MISSING_EXAMPLE'), sample)
    }
  }
})

test('an example or test cannot enter the npm archive by editing its allowlist', () => {
  const list = 'scripts/framework/files.txt'
  for (const row of ['examples/club web.mjs', 'engine/features/new mod.rs', 'docs results.json',
    'tests/acceptance/vote one-left.json', 'packages/kkwari/test consumer.mjs']) {
    const issues = inspect(list, files.get(list) + '\n' + row)
    assert.ok(issues.some(issue => issue.code === 'UNEXPECTED_PACKAGE_INPUT'), row)
  }
})

test('a root build script cannot fill in for a missing example build', () => {
  const changed = new Map(files)
  const manifest = 'examples/club/package.json'
  const club = JSON.parse(files.get(manifest))
  delete club.scripts.build
  changed.set(manifest, JSON.stringify(club))
  const page = 'examples/club/README.md'
  const issues = audit(changed, [[page, files.get(page)]]).issues
  assert.ok(issues.some(({ file, code }) => file === page && code === 'UNKNOWN_SCRIPT'))
})
