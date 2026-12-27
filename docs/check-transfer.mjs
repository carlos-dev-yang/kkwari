// Run only against a trusted build of this same source tree, e.g. from a
// second CI host. The foreign side contributes bytes and JSON, no JS or CLI.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { platform, arch } from 'node:os'
import { join, resolve } from 'node:path'
import { disposable } from '../scripts/disposable.mjs'
import { root } from '../node/paths.mjs'

if (process.argv.length !== 3) throw Error('Usage: node docs/check-transfer.mjs <trusted-other-dist>')
const other = resolve(process.argv[2])
const local = join(root, 'dist')
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const contract = readFileSync(join(local, 'contract.json'))
assert.ok(contract.equals(readFileSync(join(other, 'contract.json'))), 'Different engine contracts')
const release = readFileSync(join(local, 'release'), 'utf8').trim()
assert.match(release, /^[a-f0-9]{16}$/)
const copy = disposable()
try {
  const dist = join(copy.dir, 'dist')
  mkdirSync(join(copy.dir, 'target'))
  symlinkSync(join(root, 'target/release'), join(copy.dir, 'target/release'), 'dir')
  for (const file of ['release', 'contract.json', 'studio', 'site/studio-ui', 'site/assets/' + release])
    cpSync(join(local, file), join(dist, file), { recursive: true })
  const files = {}
  for (const [file, exposed] of [
    ['engine.wasm', 'site/assets/' + release + '/engine.wasm'],
    ['guard.wasm'],
    ['studio/press.wasm', 'site/studio-ui/engine.wasm'],
  ]) {
    const bytes = readFileSync(join(other, file))
    assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(bytes)), [])
    assert.doesNotMatch(bytes.toString('latin1'), /\/(?:Users|home)\/[^/\x00]{1,128}\/\.cargo\//)
    files[file] = { local: hash(readFileSync(join(local, file))), imported: hash(bytes) }
    writeFileSync(join(dist, file), bytes)
    if (exposed) writeFileSync(join(dist, exposed), bytes)
  }
  const run = (script) => {
    const result = copy.run(process.execPath, [script])
    assert.equal(result.status, 0, result.stderr.slice(-1300))
    const data = JSON.parse(result.stdout)
    assert.equal(data.ok, true)
    return data
  }
  const matrix = run('scripts/matrix.mjs')
  const studio = run('tests/studio-browser.mjs')
  const result = {
    ok: true,
    platform: platform(),
    arch: arch(),
    contract: hash(contract),
    files,
    matrix,
    studio,
  }
  console.log(JSON.stringify(result, null, 2))
} finally {
  copy.close()
}
