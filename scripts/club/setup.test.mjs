import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { strict as assert } from 'node:assert'
import { archiveName } from '../framework/release.mjs'

const repo = resolve(import.meta.dirname, '../..')
const source = join(repo, 'examples/club')

function fresh(t) {
  const dir = mkdtempSync(join(tmpdir(), 'kkwari club setup '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const name of ['setup.mjs', 'host.json', 'workflows', 'tests', 'package.json'])
    cpSync(join(source, name), join(dir, name), { recursive: true, dereference: false })
  const run = (cmd, args, expected = 0) => {
    const result = spawnSync(cmd, args, { cwd: dir, encoding: 'utf8', timeout: 120_000 })
    assert.equal(result.status, expected, result.stdout + result.stderr)
    return result
  }
  cpSync(join(repo, 'dist/framework', archiveName), join(dir, 'vendor', archiveName))
  run('npm', ['install', '--ignore-scripts', '--no-fund', '--no-audit', '--offline'])
  return {
    file: name => join(dir, name),
    setup: expected => run(process.execPath, ['setup.mjs'], expected),
    cli: (args, expected) => JSON.parse(run(join(dir, 'node_modules/.bin/kkwari'), args, expected).stdout),
  }
}

test('the club combines rules and independent checks once, then preserves local edits', (t) => {
  const { file, setup } = fresh(t)
  setup()
  const host = file('engine/host.json')
  assert.deepEqual(readFileSync(host), readFileSync(file('host.json')))
  for (const id of ['gallery', 'market', 'social', 'pulse']) {
    const rules = file('workflows/' + id)
    const checks = file('tests/' + id)
    const feature = file('engine/features/' + id)
    assert.ok(readdirSync(rules).every(name => name === 'contract.json' || name.endsWith('.rs')))
    for (const name of ['contract.json', 'mod.rs'])
      assert.deepEqual(readFileSync(join(feature, name)), readFileSync(join(rules, name)))
    const cases = readdirSync(join(checks, 'cases')).map(name => join('cases', name))
    for (const name of ['views.json', id === 'pulse' ? 'fixture.json' : 'fixture.mjs', ...cases])
      assert.deepEqual(readFileSync(join(feature, name)), readFileSync(join(checks, name)))
  }
  const edits = new Map([
    ['engine/host.json', '{}'],
    ['engine/features/market/mod.rs', '// a custom local policy'],
    ['engine/features/market/cases/review.json', '{"name":"local review"}'],
    ['engine/features/market/views.json', '[]'],
    ['engine/features/market/fixture.mjs', '// local service'],
    ['club.json', '{"local":true}'],
  ])
  for (const [path, value] of edits) writeFileSync(file(path), value)
  setup()
  rmSync(file('workflows'), { recursive: true })
  rmSync(file('tests'), { recursive: true })
  setup()
  for (const [path, value] of edits) assert.equal(readFileSync(file(path), 'utf8'), value)
})

test('a focused installed check detects a ranking change against the independent sort case', t => {
  const { file, setup, cli } = fresh(t)
  setup()
  const { sources, files } = cli(['context', 'social', '--case', 'sort'])
  assert.ok(files.includes('fixture.mjs'))
  assert.equal(sources['cases/sort.json'], readFileSync(file('tests/social/cases/sort.json'), 'utf8'))
  const rule = file('engine/features/social/mod.rs')
  const original = sources['mod.rs']
  assert.equal(original, readFileSync(file('workflows/social/mod.rs'), 'utf8'))
  const check = ['check', 'social', '--case', 'sort', '--brief']
  const changed = original.replace('p.likes + p.reply_count', 'p.reply_count')
  assert.notEqual(changed, original)
  writeFileSync(rule, changed)
  setup()
  const { error } = cli(check, 1)
  assert.equal(error.code, 'CASE_MISMATCH')
  assert.equal(error.file, 'social/sort')
  assert.match(error.path, /^\$\.expect\.timeline\.posts\[0\]/)
  writeFileSync(rule, original)
  const report = cli(check)
  assert.deepEqual([report.ok, report.cases, report.viewChecks, report.effects], [true, 1, 1, 5])
})

test('setup refuses a linked template before creating a partial application', (t) => {
  const { file, setup } = fresh(t)
  symlinkSync(file('package.json'), file('workflows/social/extra.json'))
  assert.match(setup(1).stderr, /regular|link/)
  assert.equal(existsSync(file('engine')), false)
})

test('missing, linked or conflicting verification files fail before init', (t) => {
  const { file, setup } = fresh(t)
  const refuse = () => {
    setup(1)
    assert.equal(existsSync(file('engine')), false)
  }
  const collision = file('tests/market/mod.rs')
  writeFileSync(collision, '// may not override the rule')
  refuse()
  rmSync(collision)
  const views = file('tests/gallery/views.json')
  rmSync(views)
  refuse()
  symlinkSync(file('package.json'), views)
  refuse()
})
