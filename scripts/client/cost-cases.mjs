// Oracles for tests/client/{costs,change-cost}.ko.md. No imports from the
// benchmark producers. This reader can run without Cargo, Go or a browser.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { statSync } from 'node:fs'
import { root } from '../../node/paths.mjs'
import { distribution } from '../stats.mjs'

export const shipped = ['market', 'social', 'pulse', 'gallery']
export const positive = (n, name) => assert.ok(Number.isFinite(n) && n > 0, name)
const sha = text => createHash('sha256').update(text).digest('hex')

export function compilation(web, modules, count) {
  assert.deepEqual(web.rebuilt, modules, 'rebuilt modules')
  assert.ok(Number.isSafeInteger(web.compiled) && web.compiled >= modules.length, 'compiled')
  if (count !== undefined) assert.equal(web.compiled, count, 'compiled artifacts')
}

function catalogue(trace, contracts, cold = false) {
  assert.ok(trace && Array.isArray(trace.crates), 'missing catalogue trace')
  assert.equal(typeof trace.sources, 'boolean', 'missing --sources flag observation')
  assert.deepEqual(trace.contracts, contracts, 'kkwari-catalog scope')
  assert.ok(trace.crates.every(name => typeof name === 'string' && /^\w+$/.test(name)), 'rustc crate name')
  if (cold) {
    assert.equal(trace.crates.filter(name => name === 'kkwari_catalog').length, 1, 'first catalogue build')
    assert.ok(trace.crates.every(name => !name.startsWith('kkwari_') ||
      ['kkwari_catalog', 'kkwari_compiler'].includes(name)), 'unrelated handler built during authoring')
  } else assert.deepEqual(trace.crates, [], 'unexpected authoring compilation')
  return trace.crates.length
}

export function growth(run, product) {
  assert.deepEqual(run.product, product, 'growth baseline')
  assert.deepEqual(run.source.map(v => v.features), [10, 40, 100])
  const first = run.source[0]
  assert.match(first.context, /^[a-f0-9]{64}$/)
  positive(first.sourceBytes, 'context bytes')
  const source = run.source.map((row, i) => {
    const { features, client, author } = row
    assert.equal(row.synthetic, features - 10)
    assert.equal(row.context, first.context)
    assert.equal(row.sourceBytes, first.sourceBytes)
    assert.equal(row.site, product.site)
    assert.equal(row.cases, [87, 147, 267][i])
    assert.equal(row.runs, row.cases * 3)
    assert.equal(row.focusedCases, 10)
    assert.equal(row.focusedRuns, 30)
    assert.equal(row.focusedRebuilt, i === 0, 'focused rebuild')
    compilation(client, i ? [] : shipped, i ? 0 : undefined)
    positive(client.ms, 'browser build time')
    for (const key of ['focusedMs', 'fullMs', 'fullBuildMs']) positive(row[key], key)
    assert.ok(row.fullBuildMs <= row.fullMs)
    assert.ok(author && typeof author.code === 'string', 'missing growth.source.author')
    assert.equal(author.screen, 'room')
    assert.deepEqual(author.exports, ['shop_totalKrw', 'live_revenueKrw'])
    assert.equal(author.code, first.author.code)
    assert.equal(author.bytes, Buffer.byteLength(author.code))
    assert.equal(author.example, sha(author.code))
    assert.ok(author.exports.every(name => author.code.includes('export const ' + name + ' =')))
    assert.equal(author.uiMs.length, 3)
    assert.equal(author.trace.length, 4)
    for (const ms of [author.first, ...author.uiMs]) positive(ms, 'authoring time')
    const builds = author.trace.map((trace, j) => catalogue(trace, ['market', 'pulse'], !i && !j))
    return {
      features, cases: row.cases, compiled: client.compiled, webMs: client.ms,
      focusedMs: row.focusedMs, fullMs: row.fullMs, fullBuildMs: row.fullBuildMs, sourceBytes: row.sourceBytes,
      author: {
        firstMs: author.first, warmMs: distribution(author.uiMs).p50, bytes: author.bytes,
        firstCompiled: builds[0], warmCompiled: builds.slice(1), contracts: author.trace[0].contracts,
      },
    }
  })

  assert.deepEqual(run.packages.map(v => v.count), [4, 12, 32])
  const packages = run.packages.map((step, i) => {
    const prior = i ? run.packages[i - 1].count : 4
    const added = Array.from({ length: step.count - prior }, (_, k) => 'stock' + (prior - 3 + k))
    // Each new browser unit has a build script and one library (scripts/unit.mjs).
    compilation(step.prefix, added, 2 * added.length)
    compilation(step.warm, [], 0)
    compilation(step.modified, ['market'], 1)
    compilation(step.restored, ['market'], 1)
    for (const key of ['prefix', 'warm', 'modified', 'restored']) positive(step[key].ms, key + ' build time')
    assert.ok(typeof step.renderer.version === 'string' && step.renderer.version.length, 'Chromium version')
    assert.equal(step.renderer.version, run.packages[0].renderer.version)
    assert.deepEqual(step.renderer.requests, { shop: ['market'], room: ['market', 'pulse', 'social'] })
    assert.match(step.site, /^[a-f0-9]{64}$/)
    if (!i) assert.equal(step.site, product.site)
    else assert.notEqual(step.site, run.packages[i - 1].site)
    positive(step.workerGzip, 'worker gzip bytes')
    return {
      count: step.count, added: added.length, addedCompiled: step.prefix.compiled,
      warmMs: step.warm.ms, editMs: step.modified.ms, workerGzip: step.workerGzip,
      chromium: step.renderer.version, requests: step.renderer.requests,
    }
  })
  return { source, packages }
}

const market = 'engine/features/market/'
const integration = 'tests/client/headless.mjs'
const expectedFiles = {
  [market + 'mod.rs']: 'business',
  [market + 'contract.json']: 'contract',
  [market + 'views.json']: 'projection test',
  [market + 'cases/free.json']: 'case',
  [market + 'cases/read.json']: 'case',
  [market + 'cases/reject.json']: 'case',
  [market + 'cases/order.json']: 'case',
  [integration]: 'integration test',
  'client/contracts.mts': 'generated',
}
const policyFiles = [market + 'mod.rs', market + 'cases/order.json', integration]
function scope(files, phase) {
  const paths = phase === 'field' ? Object.keys(expectedFiles) : [...policyFiles]
  assert.deepEqual(Object.keys(files[phase]).sort(), paths.sort(), phase + ' modified files')
  for (const path of paths) {
    const file = files[phase][path]
    assert.equal(file.category, expectedFiles[path], path)
    const before = phase === 'field' ? statSync(root + path).size : files.field[path].after
    assert.equal(file.before, before, path + ' previous byte count')
    assert.ok(Number.isSafeInteger(file.after) && file.after > 0, path + ' next byte count')
  }
  return {
    totalFiles: paths.length,
    productionFiles: paths.filter(p => ['contract', 'business'].includes(expectedFiles[p])).length,
  }
}

export function changes(data, product) {
  assert.deepEqual(data.product, product, 'change baseline')
  assert.deepEqual(data.version, [7, 8])
  assert.equal(data.field, 'freeShippingGapKrw')
  const { checks, files } = data
  const stages = {
    baseline: ['build', 'wasm-go', 'all-market', 'feature-context', 'describe'],
    field: ['stale-types', 'read', 'read', 'all-market', 'regenerate-types'],
    policy: ['order', 'order', 'all-market'],
  }
  const tail = ['describe', 'type-consumer', 'three-consumers', 'build', 'wasm-go']
  const sequence = Object.entries(stages).flatMap(([phase, tags]) =>
    (phase === 'baseline' ? tags : tags.concat(tail)).map(tag => [phase, tag]))
  assert.deepEqual(checks.map(r => [r.phase, r.tag]), sequence, 'change steps')
  const path = '$.expect.storefront.freeShippingGapKrw'
  assert.deepEqual(checks.filter(r => r.diff).map(r => [r.phase, r.tag, r.diff]), [
    ['field', 'read', { path, expected: 22000, actual: 19000 }],
    ['policy', 'order', { path, expected: 0, actual: 50000 }],
  ])
  for (const r of checks) {
    positive(r.ms, r.phase + ' ' + r.tag)
    assert.equal(r.status, r.diff || r.tag === 'stale-types' ? 1 : 0)
    const initial = r.phase === 'baseline'
    if (r.tag === 'build') compilation(r, initial ? shipped : ['market'], initial ? undefined : 1)
    if (r.tag === 'wasm-go') {
      assert.ok(r.proof.ok && r.proof.order === 56000 && r.proof.localCommands === 43)
      assert.deepEqual(r.proof.localIO, { http: 0, ws: 0 })
    }
    if (['read', 'order', 'all-market'].includes(r.tag)) {
      assert.equal(r.cases, r.tag === 'all-market' ? 10 : 1)
      assert.equal(r.runs, r.cases * 3)
      assert.equal(r.rebuilt, initial || (r.tag !== 'all-market' && !(r.diff && r.tag === 'order')))
    }
    if (r.tag === 'describe') {
      catalogue(r.trace, ['market'], initial)
      assert.equal(r.field, initial ? 'totalKrw' : data.field)
      assert.equal(r.version, initial ? 7 : 8)
      positive(r.bytes, 'description bytes')
    }
    if (r.tag === 'regenerate-types') catalogue(r.trace, [...shipped].sort())
    if (r.tag === 'type-consumer') {
      assert.ok(r.example.includes(data.field), 'example consumer')
      assert.equal(r.bytes, Buffer.byteLength(r.example))
    }
    if (r.tag === 'three-consumers') assert.equal(r.views, 9)
  }
  const metrics = {}
  for (const phase of ['field', 'policy']) {
    const rows = checks.filter(r => r.phase === phase)
    const item = tag => rows.find(r => r.tag === tag)
    const failure = rows.find(r => r.diff)
    metrics[phase] = {
      ...scope(files, phase),
      diagnosticMs: failure.ms,
      correctedMs: rows.find(r => r.tag === failure.tag && r.status === 0).ms,
      allMs: item('all-market').ms,
      typeMs: item('type-consumer').ms,
      consumerBytes: item('type-consumer').bytes,
      viewBytes: item('describe').bytes,
      describeMs: item('describe').ms,
      staleTypesMs: item('stale-types')?.ms ?? 0,
      regenerateMs: item('regenerate-types')?.ms ?? 0,
      totalCommandMs: Math.round(rows.reduce((sum, r) => sum + r.ms, 0) * 1000) / 1000,
    }
  }
  return metrics
}
