import assert from 'node:assert/strict'
import test from 'node:test'
import { inspectMatrix, inspectRuns } from '../../scripts/client/observations.mjs'
import { release } from '../../scripts/client/groups.mjs'
import { orderSummary, runSummary } from '../../scripts/client/report.mjs'

// Written from the publication and ordering requirements. No generated
// types, production catalogue, browser oracle or stored matrix is imported.
const document = {
  ok: true,
  sku: 'blue',
  fields: ['inStock', 'protocol', 'revision', 'sku', 'title', 'unitKrw', 'url'],
  unitKrw: 28000, inStock: true, revision: 'blue-v1-28000-in',
  changes: [
    { unitKrw: 28000, inStock: true, revision: 'blue-v1-28000-in' },
    { unitKrw: 32000, inStock: true, revision: 'blue-v1-32000-in' },
    { unitKrw: 32000, inStock: false, revision: 'blue-v1-32000-out' },
  ],
  statuses: { gone: 410, 'bad-price': 503, 'bad-stock': 503, unapproved: 503, reclassified: 503 },
}
const review = {
  ok: true, prices: [[28000, 24000], [25000, 24000]], revision: [3, 4], status: 409, saved: 0,
}
const pages = [
  { key: 'product-nojs' },
  { key: 'product', revision: 'blue-v1-28000-in', paid: 31000 },
  { key: 'product-repriced', stale: 409, paid: 35000, visits: [
    { revision: 'blue-v1-28000-in', http: 200, bytes: 902, browser: 200 },
    { revision: 'blue-v1-28000-in', http: 304, bytes: 0, browser: 304 },
    { revision: 'blue-v1-32000-in', http: 200, bytes: 902, browser: 200 },
    { revision: 'blue-v1-32000-out', http: 200, bytes: 896, browser: 200 },
  ] },
  { key: 'product-sold', remaining: 0 },
  { key: 'product-same-total', revision: [3, 4], paid: 52000, orders: 1, stock: 0 },
]
const read = (catalogue) => inspectRuns({ catalogue }, ['catalogue'], [])
const view = (rows) => inspectRuns({
  product: { ok: true, results: [{ name: 'firefox', version: '153', pages: rows }] },
}, ['product'], ['firefox'])

test('reject a widened public schema, wrong product transition, or accepted stale purchase', () => {
  const valid = { ok: true, document, review }
  assert.equal(read(valid).rows, 0)
  for (const change of [
    (v) => v.document.fields.push('account'),
    (v) => v.document.fields.splice(3, 1, 'cart'),
    (v) => { v.document.changes[1].unitKrw = 28000 },
    (v) => { v.document.changes[2].inStock = true },
    (v) => { v.document.changes[2].revision = 'blue-v1-32000-in' },
    (v) => { v.document.statuses.gone = 200 },
    (v) => { v.review.status = 200 },
    (v) => { v.review.saved = 1 },
  ]) {
    const bad = structuredClone(valid)
    change(bad)
    assert.throws(() => read(bad), assert.AssertionError, String(change))
  }
})

test('a bodyless response requires a previously read, unchanged product in that engine', () => {
  for (const again of [
    { http: 304, bytes: 0, browser: 304 },
    { http: 304, bytes: 0, browser: 200 },
    { http: 200, bytes: 902, browser: 200 },
  ]) {
    const rows = structuredClone(pages)
    Object.assign(rows[2].visits[1], again)
    assert.equal(view(rows).rows, 5)
  }
  for (const change of [
    (v) => { v[0].key = 'product' },
    (v) => { v[1].paid = 35000 },
    (v) => { v[2].stale = 200 },
    (v) => { v[2].paid = 31000 },
    (v) => { v[2].visits[1].bytes = 1 },
    (v) => { v[2].visits[1].account = 'private' },
    (v) => { v[2].visits[2].browser = 304 },
    (v) => { v[2].visits[2].bytes = 0 },
    (v) => { v[2].visits[2].revision = 'blue-v1-28000-in' },
    (v) => v[2].visits.pop(),
    (v) => { v[3].remaining = 42 },
    (v) => { v[4].orders = 2 },
    (v) => { v[4].revision.reverse() },
    (v) => v.push(v[0]),
    ...[0, 2, 3].map((i) => (v) => Object.assign(v[2].visits[i], { http: 304, bytes: 0, browser: 304 })),
  ]) {
    const bad = structuredClone(pages)
    change(bad)
    assert.throws(() => view(bad), assert.AssertionError, String(change))
  }
})

test('each browser group needs its own complete result, including during the Chromium repeat', () => {
  const group = () => ({
    ok: true,
    results: [{ name: 'chromium', version: '1', pages: [{ key: 'room' }], contents: ['folio', 'site'], issues: [] }],
  })
  const run = (value) => inspectRuns({ boot: group(), offline: value }, ['boot', 'offline'], ['chromium'])
  assert.equal(run(group()).rows, 2)
  for (const change of [
    (v) => { v.ok = false },
    (v) => { delete v.results },
    (v) => v.results.pop(),
    (v) => v.results.push(v.results[0]),
    (v) => { v.results[0].name = 'webkit' },
    (v) => { v.results[0].version = '2' },
    (v) => { v.results[0].pages = [] },
    (v) => { v.results[0].contents.push('other') },
    (v) => { v.results[0].issues.push('script failed') },
  ]) {
    const bad = group()
    change(bad)
    assert.throws(() => run(bad), /offline/, String(change))
  }
})

test('a live Worker port does not imply a live Go connection during restart', () => {
  const run = (connectivity) => inspectRuns({ restart: { ok: true, results: [{
    name: 'chromium', version: '1', pages: [{ key: 'shared' }], contents: ['folio', 'site'], issues: [],
    connectivity,
  }] } }, ['restart'], ['chromium'])
  const connected = { online: 'true', label: '연결됨' }
  const waiting = { online: 'false', label: '재연결 중' }
  assert.equal(run([connected, waiting, connected]).rows, 1)
  for (const wrong of [
    undefined, [connected, connected, connected], [connected, waiting],
    [connected, { ...waiting, label: '연결됨' }, connected], [connected, waiting, waiting],
  ]) assert.throws(() => run(wrong), assert.AssertionError)
})

test('revocation requires an empty first read and no delivery to the Worker or Go', () => {
  const run = (retired) => inspectRuns({ lifetime: { ok: true, results: [{
    name: 'chromium', version: '1', pages: [{ key: 'room' }], contents: ['folio', 'site'], issues: [],
    denied: 401, retired,
  }] } }, ['lifetime'], ['chromium'])
  const correct = { cleared: true, first: [true], attempts: Array(3).fill('FORBIDDEN'), messages: 0, requests: 0 }
  assert.equal(run(correct).rows, 1)
  for (const patch of [
    { first: [] }, { first: [false, true] }, { cleared: false }, { messages: 1 }, { requests: 1 },
    { attempts: ['FORBIDDEN', 'accepted', 'CLOSED'] }, { attempts: ['CLOSED'] },
    { attempts: ['FORBIDDEN', 'CLOSED', 'FORBIDDEN'] },
  ]) assert.throws(() => run({ ...correct, ...patch }), assert.AssertionError)
})

test('the macOS report requires an isolated Firefox run, never another isolated engine', () => {
  for (const wrong of ['chromium', 'webkit', 'firefox', 'headless']) {
    const results = ['chromium', 'webkit', 'firefox', 'headless'].map((name) => ({
      name, ok: true, groups: 0, data: {}, isolated: (name === 'firefox') !== (name === wrong),
    }))
    assert.throws(() => inspectMatrix({ ok: true, groups: release, results }), /isolated/)
  }
})

test('report counts result rows and distinguishes single orders from competing orders', () => {
  const engines = ['chromium', 'webkit', 'firefox'].map((name, i) => ({ name, rows: i + 1, groups: 2 }))
  const summary = runSummary({ groups: 5, engines, rows: 6 })
  assert.match(summary, /공통 검사 3개.+결과는 총 6건.+Chromium 1건 · WebKit 2건 · Firefox 3건/)
  assert.doesNotMatch(summary, /페이지를 열었다/)
  assert.match(orderSummary({ trials: 36, competing: 4, stored: 40 }), /36회.+32회.+1건씩.+4회.+2건씩.+총 40건/)
  assert.throws(() => orderSummary({ trials: 36 }), /stored order/)
  assert.throws(() => orderSummary({ trials: 36, competing: 4, stored: 36 }), /stored order/)
})

test('both SDK paths must share the owner, permissions and actual Go traffic', () => {
  const run = (result) => inspectRuns({ 'sdk-compat': { ok: true, results: [{
    name: 'chromium', version: '1', pages: [{ key: 'room' }, { key: 'room' }],
    contents: ['folio', 'site'], issues: [], ...result,
  }] } }, ['sdk-compat'], ['chromium'])
  const correct = { entry: '/assets/kkwari.js', outcomes: ['CLOSED', 'FORBIDDEN'].map((reason, i) => ({
    oldFirst: i === 0, same: true, samePort: true, duplicate: 'DUPLICATE_OWNER',
    distinct: true, invalid: 'INVALID_INPUT', getterReads: 0,
    receipt: { current: true, accepted: true }, after: { current: false, accepted: true },
    total: 31000, attached: [31000], stored: 1,
    actions: { 'GET /v1/session': 1, 'GET /v1/store': 1, 'PUT /v1/cart': 1, 'GET /v1/orders': 1 },
    cleared: true, results: Array(4).fill(reason), restart: 'DUPLICATE_OWNER',
    terminal: i ? [reason] : [], requestsAfterEnd: 0,
  })) }
  assert.equal(run(correct).rows, 2)
  for (const damage of [
    item => { item.entry = '/assets/relay.js' },
    item => { item.outcomes.reverse() },
    item => { item.outcomes[0].same = false },
    item => { item.outcomes[0].samePort = false },
    item => { item.outcomes[1].distinct = false },
    item => { item.outcomes[1].getterReads = 1 },
    item => { item.outcomes[0].invalid = 'CLOSED' },
    item => { item.outcomes[1].receipt.accepted = false },
    item => { item.outcomes[0].after.current = true },
    item => { item.outcomes[1].after.accepted = false },
    item => { item.outcomes[1].stored = 2 },
    item => { item.outcomes[1].actions['PUT /v1/cart'] = 2 },
    item => { item.outcomes[1].attached = [] },
    item => { item.outcomes[1].results[0] = 'CLOSED' },
    item => { item.outcomes[1].requestsAfterEnd = 1 },
  ]) {
    const bad = structuredClone(correct)
    damage(bad)
    assert.throws(() => run(bad), assert.AssertionError)
  }
})
