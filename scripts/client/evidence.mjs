// No browser, compiler or network required. Compare measurements to
// independent expectations before considering the source and data hashes.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { root } from '../../node/paths.mjs'
import { archive } from './archived-evidence.mjs'
import { costs } from './cost-observations.mjs'
import { fingerprint } from './fingerprint.mjs'
import { inspectMobileLifecycle } from './mobile-observations.mjs'
import { inspectMatrix } from './observations.mjs'
import { inspectOrderResult, countInterrupted } from './order-observations.mjs'
import { source } from './source.mjs'

const hash = (data) => createHash('sha256').update(data).digest('hex')
const [mode, staging, ...rest] = process.argv.slice(2)
if (
  rest.length || (staging !== undefined && (mode !== '--print-index' || !staging)) ||
  ![undefined, '--archive', '--local', '--print-index'].includes(mode)
) throw Error('Expected no flag, --archive, --local or --print-index [candidate directory]')
// Staging is read-only and only for preflight. Normal and local checks
// always verify the committed directory and its previously reviewed index.
const dir = staging ? resolve(staging) : join(root, 'evidence/client-current')
const hashes = {}
function report(name) {
  const raw = readFileSync(join(dir, name + '.json'))
  hashes[name] = hash(raw)
  const data = JSON.parse(raw)
  if (name !== 'comparison') assert.equal(data.ok, true, name)
  return data
}
function same(actual, product) {
  const { site, go, files, modules } = actual
  assert.deepEqual({ site, go, files, modules }, product, 'Expected the exact candidate')
}

function compare({ runs, bytes, summary, baseProduct, source: input }, product, stamp) {
  same(baseProduct, product)
  assert.equal(input, stamp, 'Order comparison used a different source')
  const ids = ['A', 'B', 'BW', 'C']
  assert.equal(runs.length, 36)
  assert.equal(summary.length, 8)
  const stored = runs.reduce((n, run) => n + inspectOrderResult(run), 0)
  for (const id of ids) {
    const { total, html, page, sdk, worker, wasm } = bytes[id]
    assert.ok(total > 0 && total === html + page + sdk + worker + wasm)
    assert.equal(wasm > 0, id === 'C')
    for (const mode of ['kept', 'detached', 'other']) {
      const group = runs.filter((r) => r.id === id && r.mode === mode)
      assert.equal(group.length, mode === 'other' ? 1 : 4)
      assert.ok(group.every((r) => r.review.length === 5 && r.back.length === 5 && r.runMs > 0))
      if (mode === 'other') continue
      const item = summary.find((r) => r.id === id && r.mode === mode)
      assert.equal(item.n, group.length)
      assert.equal(item.bytes, total)
      for (const key of ['readyMs', 'review', 'back', 'diagnosticMs', 'runMs']) {
        // The experiment reports the midpoint for even counts. Each
        // observation and each aggregate was rounded to 0.01 ms separately.
        const values = group.flatMap((x) => x[key]).sort((a, b) => a - b)
        const half = values.length / 2
        const median = (values[half - 1] + values[half]) / 2
        assert.ok(Number.isFinite(median) && Math.abs(item[key][0] - median) <= 0.010001)
        assert.equal(item[key][1], values[Math.ceil(values.length * 0.95) - 1])
      }
    }
  }
  const competing = runs.filter((r) => r.mode === 'other').length
  const after200 = runs.reduce((n, run) => n + countInterrupted(run.after200), 0)
  return { trials: runs.length, competing, stored, bytes, after200, summary }
}

function mobile(key, product) {
  const value = report('mobile-' + key)
  same(value.product, product)
  assert.equal(value.enginePreserved, true)
  assert.deepEqual(value.modules, ['market', 'pulse', 'social'])
  assert.ok(value.viewport >= 320 && value.viewport <= 540)
  assert.deepEqual(value.local.delta, { command: 2, http: 0, ws: 0, open: 0 })
  assert.deepEqual(value.reopened, ['/v1/changes/socket', '/v1/live/stream'])
  assert.deepEqual(
    [value.orders, value.amount, value.revenue, value.stock, value.queryReads],
    [1, 56000, 56000, 82, 1],
  )
  const startupCycles = inspectMobileLifecycle(value, key)
  const { sessionChecks, status, automaticReopens, privateRows, changedDatabase } =
    value.revocation
  assert.ok(Number.isSafeInteger(sessionChecks) && sessionChecks > 0, 'mobile session checks')
  assert.deepEqual([status, automaticReopens, privateRows, changedDatabase], [401, 0, 0, false])
  if (key.startsWith('a')) assert.equal(value.runtime.observed, key === 'a34' ? '34' : '36.1')
  else assert.equal(value.platform, 'WKWebView iOS ' + (key === 'i18' ? '18.3' : '27.3'))
  return {
    key,
    startupCycles,
    platform: value.platform,
    missing: value.missing,
    viewport: value.viewport,
    localMs: value.local.ms,
    setupMs: value.setupMs,
    exerciseMs: value.exerciseMs,
    status,
    privateRows,
    sessionChecks,
  }
}

function check(flag) {
  const stamp = source()
  const matrix = inspectMatrix(report('matrix'))
  const { product } = matrix
  if (flag === '--local' || staging) same(fingerprint(root), product)
  const reproduction = report('repro')
  same(reproduction, product)
  assert.deepEqual(reproduction.rebuilt, [product, product])
  assert.equal(reproduction.rejectedBuildIntact, true)
  assert.deepEqual(reproduction.rejectedStale, ['consumer', 'contract', 'compiled-projection'])
  assert.deepEqual(reproduction.rejectedImports, ['UI_IMPORTS_WORKER', 'WORKER_IMPORTS_UI'])
  const quality = report('quality')
  same(quality.product, product)
  assert.equal(quality.source, stamp, 'Run the quality gate on this source')
  assert.deepEqual(quality.matrix, {
    digest: hashes.matrix,
    groups: matrix.groups,
    rows: matrix.rows,
    ms: matrix.ms,
    engines: matrix.engines.map((r) => r.name),
  }, 'Quality and browser results must come from the same release run')
  assert.equal(quality.streamClient.file, 'kkwari-stream.mjs')
  assert.ok(quality.streamClient.bytes > quality.streamClient.gzip9 && quality.streamClient.gzip9 > 0)
  const { authoring } = quality
  assert.deepEqual([authoring.ok, authoring.failures, authoring.checks.length], [true, 0, 38])
  assert.ok(authoring.checks.every((item) => !item.failure && [0, 1].includes(item.status)))
  assert.equal(new Set(authoring.checks.map((r) => r.condition + ' ' + r.command)).size, 38)
  assert.deepEqual(quality.ownership, {
    ok: true, schedules: 864, checks: 11232, attempts: 33696, sends: 0,
  }, 'Each ownership schedule must check every abort, close, child notification and final read')
  assert.deepEqual([quality.cases, quality.comparisons, quality.failed], [87, 522, 0])
  assert.ok(quality.goRace && quality.node >= 430 && quality.rust >= 14)
  assert.deepEqual(
    quality.focused.map((r) => r.cases),
    [10, 5, 5, 9, 87],
  )
  assert.ok(quality.focused.every((r) => r.ok && r.runs === 3 * r.cases))
  assert.ok(quality.publication.ok && quality.publication.pages === 5)
  const mutations = report('mutation')
  assert.equal(mutations.source, stamp, 'Mutation probes used a different source')
  assert.deepEqual([mutations.detected, mutations.probes.length], [60, 60])
  assert.equal(new Set(mutations.probes.map((p) => p.label)).size, 60)
  for (const probe of mutations.probes)
    assert.ok(probe.label && (probe.diagnostic?.code || probe.diagnostic?.path), 'Missing mutation diagnostic')
  const quick = report('quick')
  same(quick.product, product)
  assert.deepEqual(
    quick.results.map((s) => s.name),
    ['chromium', 'installed-firefox', 'system-wk'],
  )
  for (const screen of quick.results) {
    assert.ok(screen.ok && screen.version && screen.sameTasks)
    assert.deepEqual([screen.pages, screen.remountRequests, screen.console], [4, [], 0])
    assert.deepEqual(screen.local, { command: 6, http: 0, open: 0, ws: 0 })
    assert.deepEqual(screen.order, [1, 31000, 83])
    assert.deepEqual(screen.methods, ['WS', 'POST', 'POST'])
    assert.deepEqual([screen.receipt, screen.latest, screen.saved], ['제출 시점 1명', 2, 3])
  }
  const navigation = {}
  for (const mode of ['empty', 'static', 'tabs', 'repeat']) {
    const trial = report('nav-' + mode)
    same(trial.product, product)
    assert.equal(trial.name, 'webkit')
    assert.equal(trial.version, matrix.engines.find((b) => b.name === 'webkit').version)
    assert.equal(trial.noWindowAnimation, mode !== 'repeat', 'Expected the specified WebKit window mode')
    assert.deepEqual([trial.mode, trial.completed, trial.target], [mode, 90, 90])
    assert.equal(trial.engines, ['empty', 'static'].includes(mode) ? 0 : 90)
    navigation[mode] = trial.completed
  }
  const system = report('system-tabs')
  same(system.product, product)
  assert.deepEqual(
    [system.name, system.version, system.target, system.completed, system.engines, system.reads, system.writes],
    ['system-wk', quick.results[2].version, 90, 90, 90, 90, 0],
    'Expected independent system WebKit navigations',
  )
  navigation.system = system.completed
  const measured = {
    ...matrix,
    quality,
    navigation,
    quick: quick.results,
    mutations: mutations.detected,
    costs: costs(report, product),
    mobile: ['a34', 'a36', 'i18', 'i27'].map((k) => mobile(k, product)),
    comparison: compare(report('comparison'), product, stamp),
  }
  const index = { source: stamp, hashes }
  const files = readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'index.json').sort()
  assert.deepEqual(files, Object.keys(hashes).map((name) => name + '.json').sort())
  if (flag === '--print-index') return index
  const prior = JSON.parse(readFileSync(join(dir, 'index.json')))
  assert.deepEqual(prior, index, 'Source or recorded observations changed')
  return { ok: true, source: stamp, files: files.length, ...measured, archive }
}

console.log(JSON.stringify(mode === '--archive' ? { ok: true, ...archive } : check(mode), null, 2))
