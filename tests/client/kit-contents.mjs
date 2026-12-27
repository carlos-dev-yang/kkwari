import assert from 'node:assert/strict'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { shipped } from '../../scripts/client/fingerprint.mjs'

// Compare the extracted bytes before executing Go, compiling the example,
// or replacing its screen. Tar metadata can differ between two packages.
export function verifyKit(folder, expected, example) {
  assert.ok(lstatSync(folder).isDirectory(), 'Expected a kit directory')
  assert.deepEqual(readdirSync(folder).sort(), ['README.md', 'folio', 'site', 'tsconfig.json'])
  for (const file of readdirSync(folder, { recursive: true, withFileTypes: true }))
    assert.ok(file.isDirectory() || file.isFile(), 'Unexpected kit entry ' + file.name)
  for (const file of ['README.md', 'tsconfig.json'])
    assert.ok(readFileSync(join(folder, file)).equals(readFileSync(join(example, file))), 'Stale kit ' + file)
  const actual = shipped(folder)
  assert.deepEqual(actual, expected, 'Extracted kit does not match the current build')
  return actual
}
