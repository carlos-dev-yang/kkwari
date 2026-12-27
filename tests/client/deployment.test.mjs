import assert from 'node:assert/strict'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { gzipSync } from 'node:zlib'
import { installBuild } from '../../scripts/client/install.mjs'
import { shipped } from '../../scripts/client/fingerprint.mjs'
import { verifyKit } from './kit-contents.mjs'

function fixture(t) {
  const root = fs.mkdtempSync(join(tmpdir(), 'kkwari install '))
  t.after(() => fs.rmSync(root, { force: true, recursive: true }))
  function tree(key, version) {
    const path = join(root, key)
    fs.mkdirSync(join(path, 'site', 'assets'), { recursive: true })
    fs.writeFileSync(join(path, 'folio'), 'go-' + version)
    fs.writeFileSync(join(path, 'site', 'assets', 'worker.js'), 'worker-' + version)
    return path
  }
  return { current: tree('client', 'before'), staging: tree('.client-candidate', 'after') }
}

test('a failed install restores the previous Go and site at the serving path', (t) => {
  const { current, staging } = fixture(t)
  const before = shipped(current)
  fs.renameSync(staging, staging + '-moved')
  assert.throws(() => installBuild(staging, current), { code: 'ENOENT' })
  assert.deepEqual(shipped(current), before)
  assert.ok(!fs.existsSync(staging + '-prior'))
})

test('a failed rollback identifies the retained backup and preserves both errors', (t) => {
  const { current, staging } = fixture(t)
  const before = shipped(current)
  const rename = fs.renameSync
  t.mock.method(fs, 'renameSync', (source, dest) => {
    if (dest === current) throw new Error('cannot move ' + source)
    return rename(source, dest)
  })
  assert.throws(() => installBuild(staging, current), (error) => {
    assert.ok(error.message.includes(staging + '-prior'))
    assert.deepEqual(error.errors.map((e) => e.message), ['cannot move ' + staging, 'cannot move ' + staging + '-prior'])
    return true
  })
  assert.deepEqual(shipped(staging + '-prior'), before)
})

test('a completed install retires only the previous tree', (t) => {
  const { current, staging } = fixture(t)
  const after = shipped(staging)
  assert.equal(installBuild(staging, current), undefined)
  assert.deepEqual(shipped(current), after)
  assert.deepEqual(fs.readdirSync(current).sort(), ['folio', 'site'])
  assert.ok(!fs.existsSync(staging + '-prior'))
})

test('a persistent cleanup fault after replacement reports the retired tree and keeps the new build', (t) => {
  const { current, staging } = fixture(t)
  const before = shipped(current)
  const after = shipped(staging)
  const prior = staging + '-prior'
  const remove = fs.rmSync
  t.mock.method(fs, 'rmSync', (path, options) => {
    if (path !== prior) return remove(path, options)
    assert.ok(options.maxRetries > 0)
    assert.deepEqual(shipped(current), after)
    throw Object.assign(new Error('still busy'), { code: 'ENOTEMPTY' })
  })
  const warning = installBuild(staging, current)
  assert.equal(warning.code, 'ENOTEMPTY')
  assert.equal(warning.path, prior)
  assert.deepEqual(shipped(current), after)
  assert.deepEqual(shipped(prior), before)
})

test('the actual kit must match the current package before its code runs, including gzip and types', (t) => {
  const { current, staging } = fixture(t)
  const write = (file, data) => fs.writeFileSync(join(current, file), data)
  const worker = 'site/assets/worker.js.gz'
  const original = gzipSync('worker-before', { level: 1 })
  const other = gzipSync('worker-before', { level: 9 })
  assert.notDeepEqual(original, other)
  write(worker, original)
  write('site/assets/kkwari.d.ts', 'current')
  for (const [file, value] of [['README.md', 'readme'], ['tsconfig.json', '{}']]) {
    write(file, value)
    fs.writeFileSync(join(staging, file), value)
  }
  const expected = shipped(current)
  assert.deepEqual(verifyKit(current, expected, staging), expected)
  for (const [file, alternate] of [
    [worker, other],
    ['site/assets/kkwari.d.ts', 'old'],
    ['folio', 'old'],
    ['README.md', 'old'],
    ['tsconfig.json', '{"strict":false}'],
  ]) {
    const saved = fs.readFileSync(join(current, file))
    write(file, alternate)
    assert.throws(() => verifyKit(current, expected, staging), /kit/i)
    write(file, saved)
  }
})
