import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { blocks } from './guides.mjs'

const repo = resolve(import.meta.dirname, '../..')

test('the development root cannot be mistaken for the framework or leak samples in npm pack', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'kkwari-root-pack-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const pack = (...args) => {
    const run = spawnSync('npm', ['pack', '--dry-run', '--offline', ...args], {
      cwd: repo,
      encoding: 'utf8',
      timeout: 30000,
      env: { PATH: process.env.PATH, HOME: home, npm_config_cache: join(home, 'cache') },
    })
    assert.ifError(run.error)
    return run
  }
  const stopped = pack('--foreground-scripts')
  assert.equal(stopped.status, 1)
  assert.match(stopped.stdout + stopped.stderr, /npm run pack:framework/)
  const fallback = pack('--ignore-scripts', '--json')
  assert.equal(fallback.status, 0, fallback.stderr)
  const [manifest] = JSON.parse(fallback.stdout)
  assert.equal(manifest.name, 'kkwari-workspace')
  for (const file of manifest.files)
    assert.match(file.path, /^(?:package\.json|README(?:\.ko)?\.md|LICENSE(?:\.md)?)$/)
})

test('English and Korean framework guides execute the same installation, renderer and automation', () => {
  const guide = (name) => blocks(join(repo, 'docs/framework', name))
  const commands = guide('README.md')
  assert.deepEqual(
    commands.map((item) => item.language),
    ['sh', 'sh', 'json', 'js', 'js'],
  )
  assert.deepEqual(guide('README.ko.md'), commands)
  const roles = JSON.parse(readFileSync(join(repo, 'examples/club/workflows/gallery/views.json'), 'utf8'))
  const voter = roles.find((role) => role.case === 'read' && role.grants.join(',') === 'audience,voter')
  assert.deepEqual(JSON.parse(commands[2].source), voter)
})

test('the installed booklet exercise has the same commands and decision in both languages', () => {
  const guide = (name) => blocks(join(repo, 'docs/framework', name))
  const english = guide('booklet.md')
  assert.deepEqual(english.map((item) => item.language), ['sh', 'json', 'sh', 'sh'])
  assert.deepEqual(guide('booklet.ko.md'), english)
  assert.match(english[0].source, /kkwari context booklet --case reject/)
  assert.match(english[2].source, /kkwari check booklet --case reject --brief/)
  assert.match(english[3].source, /kkwari build --brief/)
})

for (const example of ['renderers', 'standalone']) {
  test(example + ' stays optional with matching instructions for both languages', () => {
    const instructions = (name) =>
      blocks(join(repo, 'examples', example, name)).filter((item) => item.language === 'sh')
    const commands = instructions('README.md')
    assert.ok(commands.length)
    assert.deepEqual(instructions('README.ko.md'), commands)
    const script = commands.map((item) => item.source).join('\n')
    assert.match(script, /\.\/node_modules\/\.bin\/kkwari new meter\n/)
    assert.doesNotMatch(script, /npm (?:i|install) (?:-D |--save-dev )?kkwari\b/)
    if (example === 'renderers') assert.match(script, /npm install react@\S+ react-dom@\S+ vue@\S+/)
    else assert.match(script, /\.\/node_modules\/\.bin\/kkwari new stock --api\n/)
  })
}
