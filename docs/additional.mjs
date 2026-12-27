// Supplemental observations are not measurements from the main benchmark.
// Tie archived records to that run and compare overlapping results. Do not
// attach the historical Linux and browser measurements to a new local run.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import stock from './policy/stock.json' with { type: 'json' }

const file = (name) => resolve(import.meta.dirname, '../evidence/publication', name + '.json')
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')

export function additional(data) {
  const index = JSON.parse(readFileSync(file('index')))
  assert.equal(index.source, data.index.source)
  const read = (name) => {
    const bytes = readFileSync(file(name))
    assert.equal(digest(bytes), index.sha256[name], name + ' changed')
    const result = JSON.parse(bytes)
    if (name !== 'lighthouse' && name !== 'before') assert.equal(result.ok, true, name)
    return result
  }
  const { release, pages } = data.publicationSummary
  const before = read('before')
  const policy = read('stock-policy')
  assert.equal(policy.requirements, digest(JSON.stringify(stock)))
  assert.equal(policy.version, stock.version)
  assert.equal(policy.independentCases, stock.normal.length + stock.errors.length)
  assert.equal(policy.packageRuns, (policy.independentCases + 2) * 6)
  assert.deepEqual(policy.independent.diff, {
    path: '$.expect.stockItem.available',
    expected: 1,
    actual: 0,
  })
  assert.equal(policy.invalid.effects, 0)
  assert.equal(before.nu.messages.filter((m) => m.type === 'error').length, 4)
  assert.match(before.firefox.message, /favicon\.ico/)
  const standards = read('standards')
  const standalone = read('standalone')
  const linux = read('linux')
  const transfer = read('transfer')
  const readers = [read('reader-4180'), read('reader-4181')]
  for (const record of [standards, standalone, linux]) assert.equal(record.release, release)
  assert.equal(standalone.requests, data.deployment.requestsPerProbe)
  assert.equal(standalone.representations, data.deployment.representations)
  assert.deepEqual(standards.nu.messages, [])
  assert.deepEqual(
    standards.sources,
    JSON.parse(readFileSync(resolve(import.meta.dirname, 'standards/references.json'))),
  )
  assert.deepEqual(
    standards.results.map((r) => r.mode),
    ['static', 'hybrid', 'request'],
  )
  const paths = Object.keys(pages).sort()
  for (const row of standards.results) {
    assert.ok(row.xsd && row.malformedUrlRejected)
    assert.equal(row.ardEntries, paths.length)
    assert.equal(row.sitemapUrls, paths.length)
    assert.deepEqual(row.pages.map((p) => p.path).sort(), paths)
  }
  for (const reader of readers) {
    assert.deepEqual(reader.pages.map((p) => p.path).sort(), paths)
    assert.equal(reader.fields, 36)
    assert.equal(reader.rejectedLocalCopies.length, 8)
  }
  for (const row of readers[1].pages) assert.equal(row.revision, pages[row.path].doc.revision)
  assert.equal(transfer.commit, linux.commit)
  assert.equal(linux.check.rustPassed, data.quality.check.rustPassed)
  assert.deepEqual(linux.check.node, data.quality.check.node)
  assert.deepEqual(linux.deployment, data.deployment)
  assert.deepEqual(linux.webmcp, data.webmcp)
  const hashes = data.releaseBuild.hashes
  assert.deepEqual(
    transfer.shared,
    Object.keys(hashes).filter((key) => hashes[key] === linux.hashes[key]),
  )
  assert.deepEqual(transfer.runs.map((x) => x.platform).sort(), ['darwin', 'linux'])
  for (const run of transfer.runs) {
    assert.equal(run.contract, hashes['contract.json'])
    const [local, imported] = run.platform === 'linux' ? [linux.hashes, hashes] : [hashes, linux.hashes]
    assert.deepEqual(Object.keys(run.files).sort(), ['engine.wasm', 'guard.wasm', 'studio/press.wasm'])
    for (const [name, pair] of Object.entries(run.files)) {
      assert.equal(pair.local, local[name])
      assert.equal(pair.imported, imported[name])
    }
  }
  for (const { matrix, studio } of [linux, ...transfer.runs]) {
    assert.ok(matrix.ok && studio.ok && studio.browsers.length > 0)
    for (const k of ['groups', 'runs', 'cases', 'frames', 'effects'])
      assert.deepEqual(matrix[k], data.matrix[k])
    for (const browser of studio.browsers) {
      assert.deepEqual(browser.problems, [])
      assert.deepEqual(browser.equivalence, data.studio.browsers[0].equivalence)
      assert.deepEqual(browser.responses, data.studio.browsers[0].responses)
    }
  }
  for (const item of [...linux.publication.results, ...linux.publicReaders.results]) {
    for (const test of item.accessibility) {
      assert.deepEqual(test.violations, [])
      assert.deepEqual(test.manualReview ?? test.incomplete, [])
    }
  }
  const lighthouse = read('lighthouse')
  const trials = Object.values(lighthouse.groups).flatMap((g) => g.trials)
  assert.equal(new Set(trials.map((t) => t.name)).size, 60)
  for (const group of ['final-mobile', 'final-desktop']) {
    const result = lighthouse.groups[group]
    assert.equal(result.trials.length, 3)
    assert.deepEqual(result.capture.values, ['19,060원', '28,060원'])
  }
  return { before, standards, standalone, readers, linux, transfer, lighthouse, policy, stock }
}
