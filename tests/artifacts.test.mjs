import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { publishArtifacts, verifyEntry } from '../scripts/artifacts.mjs'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'static-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const read = () => readFileSync(join(root, 'current.json'), 'utf8')
  const files = new Map([
    ['index.mjs', "import './operation.mjs'; export const moduleName='item', open=()=>{}, openView=()=>{}"],
    ['worker.mjs', "import './operation.mjs'; self.onmessage = () => {}"],
    ['operation.mjs', 'export const id = 1'],
  ])
  const build = () =>
    publishArtifacts(
      root,
      files,
      (key) => ({ key }),
      (dir) => verifyEntry(dir, 'item'),
    )
  const { key } = build()
  const current = read()
  return {
    root,
    key,
    files,
    build,
    check() {
      assert.equal(read(), current)
      assert.deepEqual(readdirSync(root).sort(), ['current.json', key].sort())
    },
  }
}

test('only a complete static package can become current', (t) => {
  const { key, files, build, check } = fixture(t)
  assert.equal(build().key, key)
  files.delete('operation.mjs')
  assert.throws(build, { code: 'PACKAGE_ENTRY' })
  check()
})

test('the entry cannot silently depend on checkout or global modules', (t) => {
  const { files, build, check } = fixture(t)
  files.set('worker.mjs', "import 'node:os'; self.onmessage = () => {}")
  assert.throws(build, { code: 'PACKAGE_ENTRY' })
  check()
})

test('the Worker must actually install its handler', (t) => {
  const { files, build, check } = fixture(t)
  files.set('worker.mjs', 'export default 1')
  assert.throws(build, { code: 'PACKAGE_ENTRY' })
  check()
})

for (const mode of ['missing', 'tampered', 'extra', 'link']) {
  test('rejects ' + mode + ' files in a reused output', (t) => {
    const { root, key, build, check } = fixture(t)
    const file = join(root, key, 'operation.mjs')
    if (mode === 'missing' || mode === 'link') rmSync(file)
    if (mode === 'link') symlinkSync('index.mjs', file)
    if (mode === 'tampered') writeFileSync(file, 'throw new Error("must not be run")')
    if (mode === 'extra') writeFileSync(join(root, key, 'private.json'), '{}')
    assert.throws(build, { code: 'MODIFIED_PACKAGE' })
    check()
  })
}
