import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { strict as assert } from 'node:assert'
import { archiveName } from '../framework/release.mjs'

const repo = resolve(import.meta.dirname, '../..')
const source = join(repo, 'examples/club')

function fresh(t) {
  const dir = mkdtempSync(join(tmpdir(), 'kkwari club setup '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const name of ['setup.mjs', 'host.json', 'workflows', 'package.json'])
    cpSync(join(source, name), join(dir, name), { recursive: true, dereference: false })
  const run = (cmd, args, expected = 0) => {
    const result = spawnSync(cmd, args, { cwd: dir, encoding: 'utf8', timeout: 30_000 })
    assert.equal(result.status, expected, result.stdout + result.stderr)
    return result
  }
  cpSync(join(repo, 'dist/framework', archiveName), join(dir, 'vendor', archiveName))
  run('npm', ['install', '--ignore-scripts', '--no-fund', '--no-audit', '--offline'])
  return { file: (name) => join(dir, name), setup: (expected) => run(process.execPath, ['setup.mjs'], expected) }
}

test('the club copies its own inputs once, then preserves changes even without templates', (t) => {
  const { file, setup } = fresh(t)
  setup()
  const host = file('engine/host.json')
  assert.deepEqual(readFileSync(host), readFileSync(file('host.json')))
  for (const name of ['gallery','market','social','pulse'])
    assert.deepEqual(readFileSync(file('engine/features/' + name + '/mod.rs')), readFileSync(file('workflows/' + name + '/mod.rs')))
  const rule = file('engine/features/market/mod.rs')
  writeFileSync(rule, '// a custom local policy')
  writeFileSync(host, '{}')
  rmSync(file('workflows'), { recursive: true })
  setup()
  assert.equal(readFileSync(host, 'utf8'), '{}')
  assert.equal(readFileSync(rule, 'utf8'), '// a custom local policy')
})

test('setup refuses a linked template before creating a partial application', (t) => {
  const { file, setup } = fresh(t)
  symlinkSync(file('package.json'), file('workflows/social/extra.json'))
  assert.match(setup(1).stderr, /regular|link/)
  assert.equal(existsSync(file('engine')), false)
})
