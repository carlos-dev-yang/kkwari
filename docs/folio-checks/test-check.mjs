// Run from the project root with node docs/folio-checks/test-check.mjs.
import { mkdtempSync, cpSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const dir = mkdtempSync(join(tmpdir(), 'folio-audit-'))
const tests = []
try {
  for (const p of [
    'docs/renderer',
    'docs/folio-checks',
    'evidence/folio',
    'evidence/folio-guard-comparison.json',
    'evidence/folio-linux.json',
    'evidence/folio-extra-index.json',
    'evidence/folio-experiments.json',
  ])
    cpSync(p, join(dir, p), { recursive: true })
  const { additionalRuns } = await import(pathToFileURL(join(dir, 'docs/folio-checks/check.mjs')))
  const input = JSON.parse(readFileSync(join(dir, 'evidence/folio/index.json')))
  assert.equal(input.ok, true)
  const pass = () => assert.ok(additionalRuns(input))
  const index = join(dir, 'evidence/folio-extra-index.json'),
    name = 'evidence/folio-experiments.json',
    file = join(dir, name)
  const saved = readFileSync(index),
    original = readFileSync(file)
  pass()
  // Most faults carry a matching new checksum. The independent requirements
  // must catch those too. This is an isolated copy of the archived results.
  const probe = (key, edit, rehash = true) => {
    const data = JSON.parse(original),
      manifest = JSON.parse(saved)
    edit(data, manifest)
    writeFileSync(file, JSON.stringify(data, null, 2) + '\n')
    if (rehash) manifest.files[name] = createHash('sha256').update(readFileSync(file)).digest('hex')
    writeFileSync(index, JSON.stringify(manifest, null, 2) + '\n')
    try {
      assert.throws(pass, { code: 'ERR_ASSERTION' })
      tests.push(key)
    } finally {
      writeFileSync(index, saved)
      writeFileSync(file, original)
    }
    pass()
  }
  probe('omitted required file', (_, m) => delete m.files['docs/folio-checks/fanout.mjs'])
  probe('accidental edit', (d) => (d.price.after.edit = false), false)
  probe('repeated order accepted', (d) => d.swap.results[0].writes++)
  probe('squashed transient', (d) => (d.transient.results[0].trials[1].finding = null))
  probe(
    'wrong error class',
    (d) => (d.transient.results[0].trials[1].finding = d.transient.results[0].trials[3].finding),
  )
  probe('stale command', (d) => (d.feed.after.acknowledged = 7))
  probe('wrong expectation', (d) => (d.authoring.results[4].firstDifference.expected = false))
  probe('changed second module', (d) => (d.authoring.results[0].changed = 'engine/features/pulse/mod.rs'))
  probe('accepted stale display', (d) => (d.price.after.events[1].displayed[1] = '1,000원'))
  console.log(JSON.stringify({ ok: true, rejected: tests, originalRestored: true }))
} finally {
  rmSync(dir, { recursive: true, force: true })
}
