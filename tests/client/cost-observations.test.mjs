// Independent small records. Never consume or update the archived measurements here.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { statSync } from 'node:fs'
import test from 'node:test'
import * as inspect from '../../scripts/client/cost-observations.mjs'
import * as capture from '../../scripts/client/cost-run.mjs'
import { source } from '../../scripts/client/source.mjs'

const base = ['market', 'social', 'pulse', 'gallery']
const hash = text => createHash('sha256').update(text).digest('hex')
const hashes = Object.fromEntries(base.map(id => [id, hash(id).slice(0, 16)]))
const modules = Object.fromEntries(base.map(id => ['engine/' + id + '-' + hashes[id] + '.wasm', hash(id)]))
const product = { site: hash('site'), files: 109, go: hash('go'), modules }
const machine = {
  platform: 'linux', arch: 'arm64', cores: 4, cpu: 'test', rustc: 'rustc 1', cargo: 'cargo 1',
  node: 'v26.8.1', zlib: '1.3.2.1', go: 'go version go1', npm: '11', esbuild: '0.28',
  typescript: '5.9', playwright: '1.62',
}
const stamp = hash('current source')
const cold = { contracts: ['market', 'pulse'], sources: false, crates: ['serde', 'kkwari_compiler', 'kkwari_catalog'] }
const warm = { contracts: ['market', 'pulse'], sources: false, crates: [] }
const code = 'export const shop_totalKrw = 1\nexport const live_revenueKrw = 2\n// 합계'

test('only a single leading --sources belongs to the catalogue tool, never to its module list', () => {
  const prefix = ['run', '-q', '--locked', '-p', 'kkwari-compiler', '--bin', 'kkwari-catalog', '--target-dir', 'dir', '--']
  const modules = ['gallery', 'market', 'pulse', 'social']
  for (const option of [[], ['--sources']]) {
    assert.deepEqual(capture.catalogueArguments([...prefix, ...option, ...modules]),
      { contracts: modules, sources: option.length === 1 })
  }
  for (const rest of [
    [], ['--sources'], ['--sources', '--sources', ...modules], ['gallery', '--sources', 'market'],
    [...modules, '--sources'], ['--unknown', ...modules], ['market', 'market'], ['--', ...modules],
  ]) assert.throws(() => capture.catalogueArguments([...prefix, ...rest]))
  assert.throws(() => capture.catalogueArguments(['run', '--sources', ...prefix.slice(1), ...modules]))
})

function growth() {
  const edit = { rebuilt: ['market'], compiled: 1, ms: 27 }
  const reuse = { rebuilt: [], compiled: 0, ms: 12 }
  return structuredClone({
    product,
    source: [10, 40, 100].map((features, i) => ({
      features, synthetic: features - 10, cases: [87, 147, 267][i], runs: [261, 441, 801][i],
      context: hash('same order context'), sourceBytes: 27000, site: product.site,
      focusedMs: 32, focusedCases: 10, focusedRuns: 30, focusedRebuilt: i === 0,
      fullMs: 980, fullBuildMs: 151,
      client: i ? reuse : { rebuilt: base, compiled: 32, ms: 511 },
      author: {
        exports: ['shop_totalKrw', 'live_revenueKrw'], screen: 'room', code, bytes: Buffer.byteLength(code),
        example: hash(code), first: i ? 30 : 1000, uiMs: [17, 15, 16],
        trace: [i ? warm : cold, warm, warm, warm],
      },
    })),
    packages: [4, 12, 32].map((count, i) => ({
      count, site: i ? hash(String(count)) : product.site, workerGzip: 18000 + i,
      prefix: { compiled: [0, 16, 40][i], ms: 20, rebuilt: Array.from({length: [0, 8, 20][i]},
        (_, k) => 'stock' + (k + (i === 2 ? 9 : 1))) },
      warm: reuse, modified: edit, restored: edit,
      renderer: { version: '151', requests: { shop: ['market'], room: ['market', 'pulse', 'social'] } },
    })),
  })
}

test('a pre-catalogue record gives a dataset and recovery command, never a property access error', () => {
  assert.throws(() => inspect.costs(() => ({ok: true}), product), e =>
    !(e instanceof TypeError) && e.code === 'COST_EVIDENCE' && /build\.json/.test(e.message) &&
    /bench\.mjs/.test(e.message))
})

test('source, toolchain, compression, measurement role and cache conditions must match', () => {
  const data = {
    ok: true, created: '2026-01-01T00:00:00.000Z', machine,
    provenance: { format: 'relay.cost/1', kind: 'growth', source: stamp,
      conditions: { target: 'empty', goCache: 'shared', devIncremental: 'default', gzipLevel: 6, offline: true } },
  }
  const check = x => inspect.checkOrigin('growth', x, stamp, machine)
  check(data)
  for (const [name, change] of [
    ['provenance', x => delete x.provenance],
    ['source', x => { x.provenance.source = hash('obsolete source') }],
    ['kind', x => { x.provenance.kind = 'change' }],
    ['zlib', x => { x.machine.zlib = 'different' }],
    ['cargo', x => delete x.machine.cargo],
    ['node', x => { x.machine.node = 'v26.14.0' }],
    ['gzipLevel', x => { x.provenance.conditions.gzipLevel = 9 }],
    ['devIncremental', x => { x.provenance.conditions.devIncremental = 'true' }],
  ]) {
    const copy = structuredClone(data)
    change(copy)
    assert.throws(() => check(copy), new RegExp(name))
  }
})

test('web compiler, focused native check and UI catalogue remain independently observable', () => {
  const summary = inspect.growth(growth(), product)
  assert.deepEqual(summary.source.map(x => x.compiled), [32, 0, 0])
  assert.deepEqual(summary.source.map(x => x.author.firstCompiled), [3, 0, 0])
  assert.equal(summary.source[1].author.warmMs, 16)
  assert.equal(summary.source[1].author.bytes, Buffer.byteLength(code))
  assert.deepEqual(summary.packages.map(x => x.count), [4, 12, 32])
})

test('same product and example hashes cannot conceal extra work or missing measurements', () => {
  for (const [reason, mutate] of [
    ['old growth format', g => delete g.source[0].author],
    ['unrelated compilation', g => { g.source[2].client.compiled = 100 }],
    ['missing compilation count', g => delete g.source[2].client.compiled],
    ['new native work', g => { g.source[2].focusedRebuilt = true }],
    ['lost scenarios', g => { g.source[1].runs-- }],
    ['scope widened', g => { g.source[2].author.trace[0].contracts = [...base] }],
    ['rebuilt author', g => { g.source[2].author.trace[0].crates = ['kkwari_catalog'] }],
    ['missing timing', g => g.source[0].author.uiMs.pop()],
    ['missing flags', g => delete g.source[0].author.trace[0].sources],
    ['missing build time', g => delete g.packages[1].warm.ms],
    ['missing browser version', g => delete g.packages[0].renderer.version],
    ['code changed', g => { g.source[1].author.code += 'x' }],
    ['UTF-8', g => { g.source[0].author.bytes = code.length }],
    ['extra UI member', g => g.source[1].author.exports.push('feed_posts')],
    ['false warm result', g => { g.packages[0].warm.rebuilt = ['pulse'] }],
    ['extra compile', g => { g.packages[1].modified.compiled = 2 }],
    ['incomplete restoration', g => { g.packages[2].restored.rebuilt = [] }],
  ]) {
    const record = growth()
    mutate(record)
    assert.throws(() => inspect.growth(record, product), e => !(e instanceof TypeError), reason)
  }
})

function change() {
  const sdk = 'client/contracts.mts', app = 'tests/client/headless.mjs'
  const before = (file, category) => {
    const size = statSync(new URL('../../' + file, import.meta.url)).size
    return [file, { category, before: size, after: size + 21 }]
  }
  const item = name => 'engine/features/market/' + name
  const example = 'const amount = shop.freeShippingGapKrw'
  const field = Object.fromEntries([
    before(sdk, 'generated'), before(app, 'integration test'), before(item('mod.rs'), 'business'),
    before(item('contract.json'), 'contract'), before(item('views.json'), 'projection test'),
    ...['read', 'free', 'reject', 'order'].map(k => before(item('cases/' + k + '.json'), 'case')),
  ])
  const policy = Object.fromEntries([app, item('cases/order.json'), item('mod.rs')].map(file => {
    const { category, after } = field[file]
    return [file, { category, before: after, after: after + 1 }]
  }))
  const trace = { contracts: ['market'], sources: false, crates: [] }
  const check = (tag, extra) => ({ tag, status: 0, ms: 10, ...extra })
  const cases = (tag, rebuilt, n = 1) => check(tag, { rebuilt, cases: n, runs: n * 3 })
  const all = cases('all-market', false, 10)
  const build = check('build', { rebuilt: ['market'], compiled: 1 })
  const proof = check('wasm-go', { proof: {
    ok: true, localIO: {http: 0, ws: 0}, localCommands: 43, order: 56000,
  } })
  const validate = [
    check('describe', { field: 'freeShippingGapKrw', version: 8, bytes: 80, trace }),
    check('type-consumer', { bytes: Buffer.byteLength(example), example }),
    check('three-consumers', { views: 9 }), build, proof,
  ]
  const bad = (tag, expected, actual, rebuilt) => ({
    ...cases(tag, rebuilt), status: 1, ms: 13,
    diff: { path: '$.expect.storefront.freeShippingGapKrw', expected, actual },
  })
  const phase = (name, rows) => rows.map(row => ({ ...row, phase: name }))
  return structuredClone({
    field: 'freeShippingGapKrw', version: [7, 8], product, files: { field, policy },
    checks: [
      ...phase('baseline', [
        check('build', { rebuilt: base, compiled: 32 }), proof, cases('all-market', true, 10),
        check('feature-context', {bytes: 150}),
        check('describe', { field: 'totalKrw', version: 7, bytes: 70,
          trace: {contracts: ['market'], sources: false, crates: ['kkwari_catalog']} }),
      ]),
      ...phase('field', [
        check('stale-types', {status: 1, ms: 3}), bad('read', 22000, 19000, true), cases('read', true), all,
        check('regenerate-types', {trace: {contracts: [...base].sort(), sources: true, crates: []}}), ...validate,
      ]),
      ...phase('policy', [bad('order', 0, 50000, false), cases('order', true), all, ...validate]),
    ],
  })
}

test('two independent wrong values, stale types, consumer, generation and fix have distinct costs', () => {
  const {field, policy} = inspect.changes(change(), product)
  assert.deepEqual([field.totalFiles, field.productionFiles, policy.totalFiles, policy.productionFiles], [9,2,3,1])
  assert.deepEqual([field.staleTypesMs, field.diagnosticMs, field.correctedMs, field.regenerateMs], [3,13,10,10])
  assert.ok(field.consumerBytes > 0)
  assert.equal(policy.regenerateMs, 0)
  const prior = change()
  prior.checks.find(x => x.tag === 'regenerate-types').trace.sources = false
  assert.deepEqual(inspect.changes(prior, product), {field, policy})
  for (const mutate of [
    r => r.files.field['client/contracts.mts'].before--,
    r => { r.files.policy['client/contracts.mts'] = r.files.field['client/contracts.mts'] },
    r => { r.files.field['runtime/session.mjs'] = {category:'runtime',before:10,after:20} },
    r => { r.checks.find(x=>x.tag==='type-consumer').bytes++ },
    r => { r.checks.find(x=>x.tag==='read').ms = -1 },
    r => { r.checks.find(x=>x.tag==='regenerate-types').trace.contracts.pop() },
    r => { r.checks.find(x=>x.tag==='regenerate-types').trace.contracts.reverse() },
    r => { r.checks.at(-2).compiled++ },
    r => { r.checks.splice(7, 1) },
  ]) {
    const record = change()
    mutate(record)
    assert.throws(() => inspect.changes(record, product), e => !(e instanceof TypeError))
  }
})

// Exercise the actual data-set reader with small, independent records so that
// a changed checkout or regenerated evidence cannot turn a negative case green.
function build(compact) {
  const rows = []
  function row(kind, compiled, rebuilt, wrong = 0) {
    const cases = wrong ? 3 : 10
    const native = { cases, runs: cases * 3, rebuilt: compiled > 0, wallMs: 123 }
    const web = { rebuilt, compiled, wallMs: 20, hashes: { ...hashes } }
    if (wrong) {
      native.issue = { why: { path: '$.expect.storefront.totalKrw', expected: 56000, actual: 56000 + wrong } }
      web.hashes.market = hash('error' + wrong).slice(0, 16)
    }
    rows.push({ kind, web, native, diskKiB: { wasm: 5, native: 3 }, proof: { ok: true, order: 56000 } })
  }
  row('empty-project', 32, base)
  for (let i = 1; i <= 5; i++) row('warm-' + i, 0, [])
  row('unrelated-new-feature', 0, [])
  for (const id of ['units', 'subtotal', 'shortage', 'purchasable', 'can-add']) row('equivalent-' + id, 1, ['market'])
  for (let i = 1; i <= 12; i++) row('wrong-total-by-' + i, 1, ['market'], i)
  row('restored', 1, ['market'])
  row('after-rejected-build', 1, ['market'])
  return { compact, edits: 12, rows, product, badBuild: { status: 1, keptPrevious: true },
    repeatedGrowthKiB: { wasm: 0, native: 0 } }
}

function allChecks(incremental) {
  return [10, 100].map(features => {
    const cases = features === 10 ? 87 : 267
    const sample = label => ({ label, cases, runs: cases * 3, rebuilt: label !== 'unchanged',
      totalMs: 25, buildMs: 10, validationMs: 12, diskKiB: 1000 })
    const spread = value => ({ n: 3, p50: value, p95: value, min: value, max: value })
    return { features, incremental, initial: sample('initial'), warm: sample('unchanged'),
      changes: ['units', 'subtotal', 'shortage'].map(sample), build: spread(10), total: spread(25) }
  })
}

test('offline reader relates all five runs, identifies the failing file and gives a recovery command', () => {
  const input = source()
  const record = (kind, goCache, devIncremental, value) => ({
    ok: true, machine, created: '2026-01-01T00:00:00Z', ...value,
    provenance: { format: 'relay.cost/1', kind, source: input,
      conditions: { target: 'empty', goCache, devIncremental, gzipLevel: kind === 'check-cost' ? null : 6, offline: true } },
  })
  const visits = { readings: Array(10).fill(1), wasmBodyBytes: { max: 0, p50: 0 }, initMs: { p50: 1 }, raf: { p50: 1 } }
  const raw = {
    build: record('build', 'private', 'default', build(true)),
    'build-incremental': record('build-incremental', 'private', 'true', build(false)),
    growth: record('growth', 'shared', 'default', growth()),
    change: record('change', 'shared', 'default', change()),
    'check-cost': record('check-cost', 'unused', 'both', { compact: allChecks(false), incremental: allChecks(true) }),
    startup: { ok: true, product, machine, trials: 10, results: ['chromium', 'webkit'].flatMap(name =>
      ['room', 'shop', 'shared'].map(key => ({ name, key, version: '151', cold: visits, live: visits, warm: visits }))) },
  }
  const run = data => inspect.costs(key => data[key], product)
  const result = run(raw)
  assert.equal(result.checks.compact[1].totalMs, 25)
  assert.equal(result.growth.source[2].author.firstCompiled, 0)
  for (const [id, command, mutate] of [
    ['growth', 'growth.mjs', v => delete v.source[0].author],
    ['growth', 'growth.mjs', v => v.source[0].client.compiled++],
    ['change', 'change-cost.mjs', v => { v.machine.zlib = 'other compressor' }],
    ['build-incremental', '--incremental', v => v.rows[1].web.compiled++],
    ['check-cost', 'check-cost.mjs', v => v.compact[1].total.p50++],
  ]) {
    const copy = structuredClone(raw[id])
    mutate(copy)
    assert.throws(() => run({ ...raw, [id]: copy }), e =>
      e.code === 'COST_EVIDENCE' && e.dataset === id && e.message.includes(command) && !/Cannot read/.test(e.message))
  }
})
