// Check previous observations without compiling or starting a browser.
// Criteria here are explicit facts from tests/client/acceptance.ko.md.
// Printing an index does not generate fixtures, measurements or expectations.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { root } from '../../node/paths.mjs'
import { cases } from '../../tests/client/expect.mjs'
import { distribution } from '../stats.mjs'

const dir = join(root, 'evidence/client')
const bytes = (name) => readFileSync(join(dir, name + '.json'))
const read = (name) => JSON.parse(bytes(name))
const hashes = {}
function report(key, success = true) {
  const raw = bytes(key)
  hashes[key] = createHash('sha256').update(raw).digest('hex')
  const value = JSON.parse(raw)
  assert.equal(value.ok, success, key)
  return value
}
const groups =
  'headless boot cache boundary layout offline journey panels gallery switch burst delayed read-loss concurrent receipts restart link access confirm handoff authority session'.split(
    ' ',
  )
const zero = { http: 0, ws: 0 }
const products = {}
let pages = 0,
  environments = 0,
  layouts = 0,
  scans = 0,
  idle = 0,
  deliveryPages = 0,
  deliveries = 0
function checkBrowser(suite, name, extra) {
  const get = (key) => suite.data[key].results.find((x) => x.name === name)
  const entry = get('offline')
  const version = entry.version
  for (const group of groups.slice(1)) {
    const item = get(group)
    assert.equal(item.version, version)
    assert.deepEqual(item.contents, ['folio', 'site'])
    assert.deepEqual(item.issues, [])
    assert.ok(item.pages.length && item.pages.every((p) => p.workers === 1))
    pages += item.pages.length
  }
  assert.equal(get('boot').starts.length, 8)
  const seen = new Set()
  assert.deepEqual(
    get('boot').starts.map((p) => p.key),
    Object.keys(cases),
  )
  for (const page of get('boot').starts) {
    const scope = ['host', 'wall'].includes(page.key) ? page.key : 'viewer'
    assert.deepEqual(page.modules, cases[page.key])
    assert.equal(new Set(page.downloaded).size, page.downloaded.length)
    assert.ok(page.downloaded.every((m) => page.modules.includes(m)))
    for (const id of page.modules) {
      if (!seen.has(scope + '/' + id)) assert.ok(page.downloaded.includes(id))
      seen.add(scope + '/' + id)
    }
  }
  const cache = get('cache')
  assert.deepEqual([cache.otherTabDownloads, cache.recovered, cache.eviction], [0, true, true])
  assert.deepEqual(cache.rejected, { market: 'fetch', pulse: 'fetch', social: 'slot' })
  const boundary = get('boundary')
  for (const key of ['read', 'write', 'ws', 'sse', 'wasm']) assert.equal(boundary.result[key], 'blocked')
  assert.deepEqual(boundary.unauthorized, [])
  assert.deepEqual(boundary.allowed, [['PUT', '/v1/cart']])
  assert.equal(get('layout').violations, 0)
  assert.equal(get('layout').audits.length, 70)
  assert.equal(get('layout').axeScans, 33)
  layouts += get('layout').audits.length
  scans += get('layout').axeScans
  assert.deepEqual(entry.local, zero)
  assert.equal(entry.browserRequests, 0)
  assert.deepEqual(
    entry.readings,
    [6, 1, 1].map((command) => ({ command, ...zero, open: 0 })),
  )
  assert.equal(entry.controls.ws, 1)
  assert.equal(entry.controls.cartWrites, 1)
  assert.deepEqual(get('delayed').outgoing, zero)
  assert.deepEqual(get('read-loss').localOutgoing, zero)
  const cart = get('journey')
  assert.deepEqual([cart.orders, cart.paid, cart.stockAfterOrder, cart.stockAfterCancel], [1, 56000, 82, 84])
  const panel = get('panels')
  assert.deepEqual(panel.observerSequence, [3, 4, 0, 1, 4, 3])
  assert.deepEqual([panel.additionalLinks, panel.remountIO, panel.firstCart], [0, 0, 31000])
  const gallery = get('gallery'),
    switched = get('switch'),
    burst = get('burst')
  assert.ok(gallery.zeroReaders && gallery.engineReused)
  assert.deepEqual(switched.sends, ['WS', 'POST', 'WS'])
  assert.deepEqual(
    [
      switched.retained,
      switched.swaps,
      switched.receipts,
      switched.refusedBusy,
      switched.failedCandidate,
      switched.revoked,
    ],
    [4, 5, 6, 1, 1, true],
  )
  assert.deepEqual(
    [burst.ws, burst.rest, burst.receipts, burst.final, burst.reversed, burst.addedReads],
    [48, 48, 96, 97, 0, 0],
  )
  const restart = get('restart')
  assert.deepEqual(restart.before, restart.after)
  assert.ok(restart.workersUnchanged && restart.replays === 0)
  assert.equal(get('link').startup.length, 2)
  assert.ok(get('link').startup.every((s) => s.authorizedAgain && s.dials === 2))
  const receipt = get('receipts'),
    other = get('handoff')
  assert.deepEqual([receipt.orderWrites, receipt.postWrites, receipt.automaticWriteReplays], [1, 1, 0])
  assert.deepEqual(
    [other.orders, other.posts, other.confirmedByVue, other.additionalWrites, other.workerReplacements],
    [1, 1, 2, 0, 0],
  )
  assert.ok(get('access').missingWasmNoFallback)
  assert.deepEqual([get('session').rejectedSessions, get('session').unauthorizedConnections], [11, 0])
  assert.equal(get('authority').releasedTasks, 3)
  const lost = extra.data.silence.results.find((x) => x.name === name)
  assert.equal(lost.version, version)
  assert.ok(lost.stoppedMs >= 25000 && lost.remoteVote)
  assert.deepEqual([lost.reopens.length, lost.writesDuringRecovery, lost.workerReplacements], [5, 0, 0])
  assert.deepEqual(lost.issues, [])
  assert.ok(lost.pages.every((p) => p.workers === 1))
  idle += lost.pages.length
  environments++
}
for (const [host, names] of Object.entries({
  mac: ['chromium', 'webkit'],
  linux: ['firefox', 'webkit', 'chromium'],
})) {
  const suite = report(host)
  const extra = report(host + '-silence')
  const repro = report(host + '-repro')
  products[host] = suite.product
  const { site, go, files, modules } = repro
  assert.deepEqual(suite.product, { site, go, files, modules })
  assert.equal(repro.rejectedBuildIntact, true)
  assert.deepEqual(repro.rejectedImports, ['UI_IMPORTS_WORKER', 'WORKER_IMPORTS_UI'])
  const delivery = report(host + '-delivery')
  assert.deepEqual(delivery.product, suite.product)
  assert.deepEqual(
    delivery.data.latency.results.map((r) => r.name),
    names,
  )
  for (const item of delivery.data.latency.results) {
    assert.equal(item.version, suite.data.boot.results.find((r) => r.name === item.name).version)
    assert.deepEqual(item.issues, [])
    assert.equal(item.pages.length, 3)
    assert.ok(item.pages.every((p) => p.workers === 1))
    assert.deepEqual(
      [item.cycles, item.receipts, item.requests, item.restarts, item.rows.length],
      [12, 72, 96, 0, 72],
    )
    deliveryPages += item.pages.length
    deliveries += item.receipts
    for (const [i, row] of item.rows.entries()) {
      assert.equal(row.revision, i + 2)
      assert.equal(row.via, Math.floor(i / 6) % 2 === 0 ? 'ws' : 'sse')
    }
    for (const via of ['ws', 'sse'])
      for (const target of ['sender', 'socket', 'stream']) {
        const values = item.rows.filter((r) => r.via === via).map((r) => r[target])
        assert.equal(values.length, 36)
        assert.ok(values.every((v) => Number.isFinite(v) && v > 0))
        assert.deepEqual(item.latencyMs[via][target], distribution(values))
      }
  }
  assert.deepEqual(extra.product, suite.product)
  assert.deepEqual(Object.keys(suite.data), groups)
  const h = suite.data.headless
  assert.deepEqual(
    [h.localCommands, h.localIO, h.order, h.ballots, h.identicalSwitches],
    [43, zero, 56000, 2, 2],
  )
  for (const group of groups.slice(1)) {
    assert.equal(suite.data[group].ok, true)
    assert.deepEqual(
      suite.data[group].results.map((x) => x.name),
      names,
    )
  }
  for (const name of names) checkBrowser(suite, name, extra)
}
for (const kind of ['build', 'build-incremental']) {
  const build = report(kind)
  assert.equal(build.compact, kind === 'build')
  assert.deepEqual(build.product, products.mac)
  assert.equal(build.rows[0].web.rebuilt.length, 4)
  assert.equal(build.rows.find((r) => r.kind === 'unrelated-new-feature').web.compiled, 0)
  const cases = (p) => build.rows.filter((r) => r.kind.startsWith(p))
  assert.equal(cases('equivalent-').length, 5)
  assert.equal(cases('wrong-total-').length, 12)
  assert.equal(cases('warm-').length, 5)
  for (const row of cases('warm-')) assert.equal(row.web.compiled, 0)
  for (const row of [...cases('equivalent-'), ...cases('wrong-total-')])
    assert.deepEqual(row.web.rebuilt, ['market'])
  for (const row of cases('equivalent-')) assert.ok(row.native.cases === 8 && row.proof.ok)
  for (const [i, row] of cases('wrong-total-').entries()) {
    const diff = row.native.issue.why
    assert.equal(diff.path, '$.expect.storefront.totalKrw')
    assert.equal(diff.actual - diff.expected, i + 1)
  }
  const first = build.rows[0].web.hashes
  assert.deepEqual(first, build.rows.at(-1).web.hashes)
  for (const [id, short] of Object.entries(first))
    assert.ok(products.mac.modules['engine/' + id + '-' + short + '.wasm'].startsWith(short))
  assert.ok(build.badBuild.keptPrevious)
}
for (const kind of ['growth', 'growth-compact']) {
  const growth = report(kind)
  assert.deepEqual(
    growth.source.map((v) => v.features),
    [10, 40, 100],
  )
  assert.equal(new Set(growth.source.map((v) => v.context)).size, 1)
  assert.ok(growth.source.every((v) => v.site === products.mac.site))
  assert.deepEqual(
    growth.packages.map((v) => v.count),
    [4, 12, 32],
  )
  for (const step of growth.packages) {
    assert.deepEqual(step.renderer.requests, { shop: ['market'], room: ['market', 'pulse', 'social'] })
    assert.deepEqual(step.modified.rebuilt, ['market'])
    assert.equal(step.warm.compiled, 0)
  }
}
const allChecks = report('check-cost')
for (const mode of ['compact', 'incremental']) {
  assert.deepEqual(
    allChecks[mode].map((v) => v.features),
    [10, 100],
  )
  for (const trial of allChecks[mode]) {
    assert.deepEqual(
      trial.changes.map((v) => v.label),
      ['units', 'subtotal', 'shortage'],
    )
    for (const row of [trial.initial, trial.warm, ...trial.changes]) {
      assert.equal(row.cases, trial.features === 10 ? 85 : 265)
      assert.equal(row.runs, row.cases * 3)
      assert.ok(row.totalMs >= row.buildMs && row.diskKiB > 0)
    }
  }
}
const timed = report('startup')
assert.deepEqual(timed.product, products.mac)
assert.equal(timed.trials, 10)
assert.equal(timed.results.length, 6)
let visits = 0
for (const measurement of timed.results) {
  for (const k of ['cold', 'live', 'warm']) {
    assert.equal(measurement[k].readings.length, timed.trials)
    visits += measurement[k].readings.length
  }
  assert.equal(measurement.live.wasmBodyBytes.max, 0)
}
for (const name of ['chromium', 'webkit']) {
  const rerun = report(name + '-repeat')
  assert.deepEqual(rerun.product, products.mac)
  assert.deepEqual([rerun.mode, rerun.completed, rerun.engines], ['repeat', 90, 90])
}
const control = report('chromium-static')
assert.deepEqual([control.completed, control.engines], [90, 0])
for (const [key, host, name, mode] of [
  ['chromium-tabs', 'mac', 'chromium', 'tabs'],
  ...['static', 'empty', 'repeat', 'tabs'].map((mode) => ['linux-webkit-' + mode, 'linux', 'webkit', mode]),
  ['linux-chromium-repeat', 'linux', 'chromium', 'repeat'],
  ['linux-firefox-repeat', 'linux', 'firefox', 'repeat'],
]) {
  const r = report(key)
  assert.deepEqual(r.product, products[host])
  const expected = ['tabs', 'repeat'].includes(mode) ? 90 : 0
  assert.deepEqual([r.name, r.mode, r.completed, r.engines], [name, mode, 90, expected])
}
const limitations = []
for (const mode of ['static', 'empty']) {
  // Report known failed diagnostic controls explicitly. A matched failure
  // is never included in the number of successful application checks.
  const v = report('webkit-' + mode, false)
  assert.deepEqual(v.product, products.mac)
  assert.deepEqual(
    [v.mode, v.attempt, v.blank, v.requests, v.observed, v.controlStatus, v.engines],
    [mode, 64, true, 0, [], 200, 0],
  )
  limitations.push({
    name: v.name,
    version: v.version,
    mode,
    completed: v.completed,
    target: v.target,
    stage: v.stage,
  })
}
const quality = report('quality')
assert.equal(quality.cases, 85)
assert.equal(quality.comparisons, 510)
assert.equal(quality.failed, 0)
assert.ok(quality.goRace && quality.node > 300)
assert.equal(quality.repeat.site, products.mac.site)
assert.equal(quality.repeat.groups, groups.length)
assert.deepEqual(quality.repeat.environments, ['chromium', 'webkit'])
assert.deepEqual(
  quality.focused.map((c) => c.cases),
  [8, 5, 5, 9, 85],
)
assert.ok(quality.focused.every((c) => c.ok && c.runs === c.cases * 3))
assert.equal(quality.rust, 12)
assert.ok(quality.smoke.ok && products.mac.site.startsWith(quality.smoke.site))

// Retain all original observations and both incomplete WebKit controls.
// Source identity is historical. Never compare the new binary to this build.
assert.equal(
  createHash('sha256').update(bytes('index')).digest('hex'),
  'ba7ba23639407ad4f21ffb4efea92879461e2513468f3d458f4e636d93382382',
  'Changed archived index',
)
const source = '4c33e322e63b7c08706b0e821c8625bb5baafce9f4598b0900112ad37ab96428'
assert.deepEqual(read('index'), { source, hashes }, 'Archived observation changed')
export const archive = Object.freeze({
  commit: 'e6adc1395b7cf173e90bcca2d73557bac3a3ea76',
  source,
  groups: groups.length,
  environments,
  pages,
  idle,
  deliveryPages,
  deliveries,
  layouts,
  scans,
  visits,
  limitations,
})
