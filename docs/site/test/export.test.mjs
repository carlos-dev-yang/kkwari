import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { root } from './document.mjs'

const executable = fileURLToPath(new URL('export.mjs', root))
const pages = ['index.html', 'guide.html', 'reference.html', 'print-club.html', 'architecture.html'].flatMap(p => [p, 'ko/' + p])
const files = [...pages, 'assets/physalis.webp', 'assets/site.css', 'assets/site.js']

test('export only the ten pages and their three local assets, with Node alone', t => {
  const temp = mkdtempSync(join(tmpdir(), 'kkwari site '))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const run = (...args) => spawnSync(process.execPath, [executable, ...args], {
    cwd: temp, encoding: 'utf8', env: { PATH: '' },
  })
  const output = run('static site')
  assert.equal(output.status, 0, output.stderr)
  const dir = join(temp, 'static site')
  const paths = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(d => d.isFile()).map(d => relative(dir, join(d.parentPath, d.name)))
  assert.deepEqual(paths.sort(), files.sort())
  for (const file of files)
    assert.deepEqual(readFileSync(join(dir, file)), readFileSync(new URL(file, root)), file)

  writeFileSync(join(dir, 'index.html'), 'keep this file')
  assert.equal(run('static site').status, 1)
  assert.equal(readFileSync(join(dir, 'index.html'), 'utf8'), 'keep this file')
  assert.equal(run('unexpected', 'argument').status, 1)
  assert.equal(run().status, 1)
  assert.deepEqual(readdirSync(temp), ['static site'])
})
