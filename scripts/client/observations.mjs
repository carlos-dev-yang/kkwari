// Recheck observations from the whole candidate. Do not import business code
// or take expected counts, prices or field names from generated contracts.
import assert from 'node:assert/strict'
import { cases } from '../../tests/client/expect.mjs'
import { distribution } from '../stats.mjs'
import { release, headlessGroups } from './groups.mjs'

const none = { http: 0, ws: 0 }
function expect(actual, fields, label) {
  for (const [key, value] of Object.entries(fields))
    assert.deepEqual(actual[key], value, (label ?? '') + ' ' + key)
}

// A result row can involve several tabs. Reconcile each requested group
// and engine independently before summing rows across the run.
export function inspectRuns(data, groups, browsers) {
  assert.deepEqual(Object.keys(data), groups)
  assert.equal(new Set(browsers).size, browsers.length, 'Duplicate browser')
  const versions = new Map()
  let rows = 0
  for (const key of groups) {
    const group = data[key]
    assert.equal(group.ok, true, key)
    if (headlessGroups.includes(key)) {
      assert.equal(group.results, undefined, key)
      if (key === 'catalogue') catalogue(group)
      continue
    }
    assert.ok(browsers.length && Array.isArray(group.results), key)
    assert.deepEqual(group.results.map((r) => r.name), browsers, key)
    for (const trial of group.results) {
      const { name, version, pages } = trial
      assert.ok(typeof version === 'string' && version.length, key)
      if (versions.has(name)) assert.equal(version, versions.get(name), key)
      versions.set(name, version)
      assert.ok(Array.isArray(pages) && pages.length && pages.every((p) => p?.key), key)
      if (!['product', 'compatibility'].includes(key))
        expect(trial, { contents: ['folio', 'site'], issues: [] }, key)
      if (key === 'product') product(pages)
      if (key === 'sdk-compat') {
        assert.equal(pages.length, 2)
        assert.equal(trial.entry, '/assets/kkwari.js')
        assert.deepEqual(trial.outcomes, ['CLOSED', 'FORBIDDEN'].map((reason, index) => ({
          oldFirst: index === 0, same: true, samePort: true, duplicate: 'DUPLICATE_OWNER',
          distinct: true, invalid: 'INVALID_INPUT', getterReads: 0,
          receipt: { current: true, accepted: true }, after: { current: false, accepted: true },
          total: 31000, attached: [31000], stored: 1,
          actions: { 'GET /v1/session': 1, 'GET /v1/store': 1, 'PUT /v1/cart': 1, 'GET /v1/orders': 1 },
          cleared: true, results: Array(4).fill(reason), restart: 'DUPLICATE_OWNER',
          terminal: index === 0 ? [] : [reason], requestsAfterEnd: 0,
        })), key)
      }
      if (key === 'restart') {
        const connected = { online: 'true', label: '연결됨' }
        assert.deepEqual(trial.connectivity, [connected, { online: 'false', label: '재연결 중' }, connected],
          'A Worker can stay alive while its Go link reconnects')
      }
      if (key === 'lifetime') {
        assert.equal(trial.denied, 401)
        assert.ok(trial.retired, 'Missing post-revocation reads')
        expect(trial.retired, {
          cleared: true, first: [true], attempts: Array(3).fill('FORBIDDEN'), messages: 0, requests: 0,
        }, key)
      }
      rows += pages.length
    }
  }
  return { rows, versions: Object.fromEntries(versions) }
}

function catalogue({ document, review }) {
  assert.deepEqual(document, {
    ok: true,
    sku: 'blue',
    fields: ['inStock', 'protocol', 'revision', 'sku', 'title', 'unitKrw', 'url'],
    unitKrw: 28000,
    inStock: true,
    revision: 'blue-v1-28000-in',
    changes: [
      { unitKrw: 28000, inStock: true, revision: 'blue-v1-28000-in' },
      { unitKrw: 32000, inStock: true, revision: 'blue-v1-32000-in' },
      { unitKrw: 32000, inStock: false, revision: 'blue-v1-32000-out' },
    ],
    statuses: { gone: 410, 'bad-price': 503, 'bad-stock': 503, unapproved: 503, reclassified: 503 },
  })
  assert.deepEqual(review, {
    ok: true,
    revision: [3, 4],
    prices: [
      [28000, 24000],
      [25000, 24000],
    ],
    status: 409,
    saved: 0,
  })
}

function product(pages) {
  const visits = pages[2]?.visits
  assert.ok(Array.isArray(visits), 'product visits')
  assert.deepEqual(pages, [
    { key: 'product-nojs' },
    { key: 'product', revision: 'blue-v1-28000-in', paid: 31000 },
    { key: 'product-repriced', stale: 409, paid: 35000, visits },
    { key: 'product-sold', remaining: 0 },
    { key: 'product-same-total', revision: [3, 4], paid: 52000, orders: 1, stock: 0 },
  ])
  assert.deepEqual(visits.map((v) => v.revision), [
    'blue-v1-28000-in', 'blue-v1-28000-in', 'blue-v1-32000-in', 'blue-v1-32000-out',
  ])
  for (const [i, visit] of visits.entries()) {
    const { http, bytes, browser } = visit
    assert.deepEqual(Object.keys(visit).sort(), ['browser', 'bytes', 'http', 'revision'])
    // Only the second navigation reuses an already verified representation.
    if (i === 1 && http === 304) {
      assert.equal(bytes, 0)
      assert.ok(browser === 200 || browser === 304)
    } else {
      assert.deepEqual([http, browser], [200, 200])
      assert.ok(Number.isSafeInteger(bytes) && bytes > 0)
      if (i === 1) assert.equal(bytes, visits[0].bytes)
    }
  }
}

function shared({ data, rows }) {
  assert.equal(inspectRuns(data, headlessGroups, []).rows, rows)
  expect(data.headless, {
    ok: true,
    engines: ['gallery', 'market', 'pulse', 'social'],
    browser: false,
    localCommands: 43,
    localIO: none,
    order: 56000,
    ballots: 2,
    identicalSwitches: 2,
    typedFailures: 3,
    staleOffers: 3,
  })
  expect(data['history-query'], {
    ok: true,
    checked: 'market.history',
    independentReplies: [1, 0],
    writes: 2,
    saved: 2,
    queryNotifications: 0,
    concurrent: 4,
    overflowHttp: 0,
    denied: 401,
  })
  const { review } = data.catalogue
  return { local: data.headless.localCommands, staleOrder: review.status, stored: review.saved }
}
function delivery(item) {
  expect(item, { cycles: 12, receipts: 72, requests: 96, restarts: 0 })
  assert.equal(item.rows.length, 72)
  item.rows.forEach((r, i) => expect(r, { revision: i + 2, via: Math.floor(i / 6) % 2 === 0 ? 'ws' : 'sse' }))
  const times = {}
  for (const via of ['ws', 'sse']) {
    const rows = item.rows.filter((r) => r.via === via)
    for (const key of ['sender', 'socket', 'stream']) {
      const series = rows.map((r) => r[key])
      assert.ok(series.every((t) => Number.isFinite(t) && t > 0))
      assert.deepEqual(distribution(series), item.latencyMs[via][key])
    }
    times[via] = distribution(rows.map((r) => Math.max(r.sender, r.socket, r.stream)))
  }
  return times
}
function browser(batch) {
  const { data, name, version, rows, isolated } = batch
  const keys = release.filter((key) => !headlessGroups.includes(key))
  assert.deepEqual(inspectRuns(data, keys, [name]), { rows, versions: { [name]: version } })
  const get = (key) => data[key].results[0]
  const check = (key, value) => expect(get(key), value, key)
  const boot = get('boot')
  assert.deepEqual(
    boot.starts.map((x) => x.key),
    Object.keys(cases),
  )
  for (const start of boot.starts) {
    assert.deepEqual(start.modules, cases[start.key])
    assert.ok(start.downloaded.every((id) => start.modules.includes(id)))
  }
  check('cache', { otherTabDownloads: 0, recovered: true, eviction: true })
  check('boundary', { unauthorized: [], allowed: [['PUT', '/v1/cart']] })
  for (const kind of ['read', 'write', 'ws', 'sse', 'wasm'])
    assert.equal(get('boundary').result[kind], 'blocked')
  check('layout', { violations: 0, axeScans: 33 })
  assert.equal(get('layout').audits.length, 70)
  check('offline', {
    local: none,
    browserRequests: 0,
    readings: [6, 1, 1].map((command) => ({ command, ...none, open: 0 })),
  })
  expect(get('offline').controls, { ws: 1, cartWrites: 1 })
  check('delayed', { outgoing: none })
  check('read-loss', { localOutgoing: none, writesOnRefresh: 0, old: 31000, current: 56000 })
  check('journey', { orders: 1, paid: 56000, stockAfterOrder: 82, stockAfterCancel: 84 })
  check('history', {
    customerBeforeSubmit: 32,
    recent: 30,
    earlier: 2,
    stale: 409,
    restoredAfterZeroReaders: true,
    olderCancelled: true,
    duringReview: none,
    submitDuringRead: 1,
    concurrentRoom: { concurrent: 4, overflowHttp: 0, replaced: true, denied: 401, discarded: 2 },
  })
  check('query-sdk', { rejected: 9, saved: 1, reads: 3 })
  check('panels', {
    observerSequence: [3, 4, 0, 1, 4, 3],
    additionalLinks: 0,
    remountIO: 0,
    firstCart: 31000,
  })
  check('gallery', { zeroReaders: true, engineReused: true })
  check('switch', {
    sends: ['WS', 'POST', 'WS'],
    retained: 4,
    swaps: 5,
    receipts: 6,
    refusedBusy: 1,
    failedCandidate: 1,
    revoked: true,
  })
  check('burst', { ws: 48, rest: 48, receipts: 96, final: 97, reversed: 0, addedReads: 0 })
  check('concurrent', { postCount: 1, finalQuantity: 4 })
  check('restart', { workersUnchanged: true, replays: 0, after: get('restart').before })
  check('terms', { old: 56000, current: 56000, reviewedAgain: true, orders: 1, workerRetained: true })
  assert.ok(get('link').startup.every((r) => r.authorizedAgain && r.dials === 2))
  check('receipts', { orderWrites: 1, postWrites: 1, automaticWriteReplays: 0 })
  check('handoff', { orders: 1, posts: 1, confirmedByVue: 2, additionalWrites: 0, workerReplacements: 0 })
  check('confirm', { submitted: ['cast', 'status', 'status'], accepted: 1, reattachCommands: 0 })
  check('summary', {
    amounts: [
      [31000, 3000],
      [56000, 0],
    ],
    localCommands: 2,
    localIO: 0,
    order: 56000,
  })
  check('lifetime', {
    rendered: [0, 56000, 56000],
    cleared: true,
    staleCommits: 0,
    reattachReads: 0,
    denied: 401,
  })
  check('kit', {
    local: none,
    localTransitions: 7,
    orderPosts: 1,
    recovered: true,
    typeRejections: 6,
    revoked: true,
    readme: ['0원', '31,000원'],
  })
  check('author-consumer', { reattachRequests: 0, saved: 1, revoked: true, parts: true })
  check('access', { missingWasmNoFallback: true, remainingPrivateRows: 0 })
  check('session', { rejectedSessions: 11, unauthorizedConnections: 0, sameAccountChangedGrants: true })
  check('authority', { denied: 401, releasedTasks: 3, automaticReopens: 0 })
  check('compatibility', { writes: 0 })
  // Required APIs and failed startups must release all resources. Optional
  // APIs, denied cache and an unused transport must leave one task working.
  const starts = get('compatibility').pages
  assert.equal(new Set(starts.map((p) => p.key)).size, 55)
  assert.deepEqual(
    starts.filter((p) => p.active).map((p) => p.key),
    [
      'ordinary',
      'document.Promise.withResolvers',
      'worker.Promise.withResolvers',
      'worker.AbortSignal.any',
      'WebView 113',
      'WebView 113 SSE',
      'unused EventSource',
      'unused WebSocket',
      'unavailable switch',
      'unused MessageChannel',
      'unused document APIs',
      'no cache',
      'no cache digest',
      'denied cache',
      'stalled cache',
      'quota',
    ],
  )
  const failures = starts.filter((p) => !p.active)
  assert.equal(failures.length, 39)
  for (const p of starts) {
    assert.equal(p.created - p.terminated, p.active)
    assert.equal(p.ports, p.active)
  }
  const quiet = get('silence')
  assert.ok(quiet.stoppedMs >= 25000 && quiet.remoteVote && quiet.reopens.length === 5)
  check('silence', { writesDuringRecovery: 0, workerReplacements: 0 })
  const idle = get('idle')
  const inactive = idle.measurements.detached
  assert.ok(idle.matchesUnmodifiedWorker && inactive.alive > 0)
  expect(idle.proof, { observers: [4, 0, 4], first: { react: 56000, vue: 56000 }, quantity: 2, orders: 0 })
  for (const key of ['detach', 'detached', 'reattach']) {
    assert.deepEqual(idle.proof.calls[key], { room: { command: 0, ...none, open: 0 }, bothTabs: [] })
  }
  expect(inactive, { ws: 0, sse: 0, changes: 0, plan_read: 0, query: 0, errors: 0, totalKrw: 56000 })
  assert.ok(inactive.ms >= 8000 && inactive.samples >= 1 && inactive.sampleBytes > 0)
  assert.equal(inactive.buckets, inactive.samples * 60)
  const idleBytesPerSecond = Math.round((inactive.sampleBytes * 1000) / inactive.ms)
  return {
    name,
    version,
    isolated,
    rows,
    groups: keys.length,
    faults: failures.length,
    sdk: get('sdk-compat').outcomes,
    latency: delivery(get('latency')),
    ms: batch.ms,
    reopens: quiet.reopens.length,
    idleMs: inactive.ms,
    idleBytesPerSecond,
  }
}

export function inspectMatrix(report) {
  expect(report, { ok: true, groups: release })
  assert.deepEqual(
    report.results.map((v) => v.name),
    ['chromium', 'webkit', 'firefox', 'headless'],
  )
  for (const r of report.results) {
    assert.equal(r.isolated, r.name === 'firefox', r.name + ' isolated')
    assert.equal(r.ok, true, r.name)
    assert.equal(r.groups, Object.keys(r.data).length, r.name)
  }
  const batches = report.results.slice(0, 3)
  const engines = batches.map(browser)
  const kit = batches[0].data.kit.deployment
  expect(kit, { go: report.product.go, modules: report.product.modules }, 'kit')
  assert.ok(Number.isSafeInteger(kit.files) && kit.files > 0)
  assert.match(kit.site, /^[a-f0-9]{64}$/)
  assert.notEqual(kit.site, report.product.site)
  for (const batch of batches.slice(1)) assert.deepEqual(batch.data.kit.deployment, kit, batch.name + ' kit')
  return {
    product: report.product,
    kit,
    ms: report.ms,
    engines,
    shared: shared(report.results[3]),
    groups: report.groups.length,
    rows: engines.reduce((n, b) => n + b.rows, 0),
  }
}
