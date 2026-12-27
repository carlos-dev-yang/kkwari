// Publish an offline, human-readable view of a verified local evidence set.
// Recompute each example's trace and require exact parity with the stored run.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { root } from '../node/paths.mjs'
import { currentRelease } from '../publication/release.mjs'
import { digest } from '../publication/core.mjs'
import { audit } from '../publication/audit.mjs'
import { display } from '../publication/render/format.mjs'
import { additional } from './additional.mjs'
import { embedFilm } from './folio-checks/film.mjs'
import { additionalRuns } from './folio-checks/check.mjs'
import { observations } from './policy/observations.mjs'

const dir = resolve(root, process.argv[2] ?? 'evidence/folio')
const read = (key) => JSON.parse(readFileSync(resolve(dir, key + '.json')))
const verifyIndex = () =>
  execFileSync(process.execPath, [root + 'scripts/evidence.mjs', '--check', dir], { stdio: 'inherit' })
verifyIndex()
const { engines, manifest } = await import('../node/cores.mjs')
const { load, names, verify } = await import('../node/scenarios.mjs')
const { requireCases } = await import('../node/checker.mjs')
const { viewCases } = await import('../node/view-cases.mjs')
const { drive } = await import('../node/views.mjs')
const data = Object.fromEntries(
  [
    'index',
    'controller',
    'controllerBrowser',
    'folioChecks',
    'folioTouch',
    'folioLedger',
    'folioCompetition',
    'folioDelivery',
    'folioPaths',
    'folioBrowser',
    'folioWorkers',
    'folioTabs',
    'folioTour',
    'folioClock',
    'folioCost',
    'folioRender',
    'controllerPolicy',
    'matrix',
    'quality',
    'mutations',
    'validation',
    'measure',
    'scale',
    'runtime',
    'browser',
    'studio',
    'studioPerformance',
    'publication',
    'publicationCost',
    'releaseBuild',
    'deployment',
    'webmcp',
    'publicReaders',
    'switching',
  ].map((key) => [key, read(key)]),
)
if (dir === resolve(root, 'evidence/folio')) {
  data.crossChecks = additionalRuns(data.index)
  assert.ok(data.crossChecks, 'The archived diagnostics must describe this release')
  if (process.env.KKWARI_REVIEW_FILM) {
    data.film = embedFilm(process.env.KKWARI_REVIEW_FILM, data.crossChecks.lab.film)
  }
}
if (dir === resolve(root, 'evidence/controller')) {
  Object.assign(data, observations(data.index))
  for (const side of Object.values(data.controllerHttp.targets)) {
    for (const { quote, receipt, revertedPublic } of data.controllerBrowser.results) {
      assert.deepEqual(
        side.stages.map((x) => x.published),
        [quote[0], quote[1], quote[1], revertedPublic],
      )
      assert.deepEqual(
        side.stages.map((x) => x.saved),
        [null, null, receipt, receipt],
      )
    }
  }
}
// The replay and the live tour are intentionally different scenarios.
const path = data.folioPaths
assert.equal(path.paths.length, 8)
assert.deepEqual(
  path.phases.filter((p) => p[3]).map((p) => p[3]),
  path.requests.map((r) => r.action),
)
assert.equal(path.requests.filter((r) => r.action === 'market.order').length, 1)
assert.equal(path.requests[3].body.dueKrw, 52000)
assert.equal(path.requests[3].body.reference, path.requests[4].body.reference)
assert.equal(path.requests[4].method, 'GET')
assert.equal(path.requests[4].action, 'market.status')
const { activeOrders, cancelled, revenueKrw, interactions } = data.folioTour
assert.deepEqual([activeOrders, cancelled, revenueKrw, interactions], [2, 1, 87000, 6])
assert.deepEqual(
  data.folioClock.stages.map((s) => s.stage),
  ['ordered', 'printing', 'shipped'],
)
for (const run of data.folioTabs.results) {
  assert.equal(run.tabs, 8)
  assert.equal(run.rendered.length, run.tabs)
  assert.ok(run.oldReceipt.confirmed && run.expiryThenReconnect)
  assert.equal(run.oldReceipt.rendered.last, 70)
  assert.deepEqual(run.errors, [])
}
assert.deepEqual(
  data.folioLedger.results.map((r) => r.target),
  ['native', 'wasm'],
)
for (const item of data.folioLedger.results) {
  assert.deepEqual(
    [
      item.rounds,
      item.writes,
      item.orderCount,
      item.revenueKrw,
      item.actionCount,
      item.sold,
      item.productKrw,
      item.visiblePosts,
      item.reopened,
    ],
    [28, 167, 22, 1083000, 84, 39, 1068000, 24, true],
  )
  assert.deepEqual(item.stock, { blue: 73, coast: 43, sun: 61, forest: 32, ink: 1, lemon: 24 })
}
assert.deepEqual(
  data.folioTour.commits.map((r) => r.sequence),
  Array.from({ length: 16 }, (_, i) => 2 + i),
)
const screens = data.folioTour.observers
const parties = [...new Set(screens.map((r) => r.actor))]
assert.ok(parties.length >= 2)
assert.equal(screens.length, parties.length * 3)
for (const actor of parties) {
  const group = screens.filter((item) => item.actor === actor)
  assert.deepEqual(
    group.map((item) => item.screen),
    ['shop', 'live', 'feed'],
  )
  for (const { rows } of group) {
    assert.equal(rows[0][0], 1)
    for (let i = 1; i < rows.length; i++) assert.ok(rows[i][0] >= rows[i - 1][0])
  }
  assert.deepEqual(group[1].rows.at(-1).slice(1), [2, 87000, 6])
  assert.deepEqual(group[2].rows.at(-1).slice(1), [5, 2, 2])
}
const browsers = data.folioBrowser.results.map((r) => r.name)
assert.ok(browsers.length)
for (const report of [
  data.folioTabs,
  data.controllerBrowser,
  data.folioWorkers,
  data.folioTouch,
  data.folioDelivery,
])
  assert.deepEqual(
    report.results.map((r) => r.name),
    browsers,
  )
assert.deepEqual(
  data.folioCompetition.results.map((r) => [r.target, r.delayed]),
  [
    ['native', false],
    ['native', true],
    ['wasm', false],
    ['wasm', true],
  ],
)
for (const { orderReadouts, cancel, dom, errors } of data.folioCompetition.results) {
  assert.deepEqual(orderReadouts.map((row) => row.status).sort(), [200, 409, 409])
  assert.deepEqual(
    orderReadouts.map((row) => row.actor),
    ['seoyun', 'daon', 'seoyeon'],
  )
  for (const row of orderReadouts) {
    const won = row.status === 200
    assert.equal(row.actor === cancel.winner, won)
    assert.equal(row.historyDialog, won)
    assert.equal(row.accepted, won ? 1 : 0)
    assert.equal(row.warning.length > 0, !won)
    assert.equal(row.cart, won ? '0원' : '54,000원')
    assert.equal(row.revenue, '54000')
  }
  assert.deepEqual([cancel.stock, cancel.orders, cancel.revenue], [[84, 1], 1, 0])
  assert.equal(dom.length, 6)
  assert.deepEqual(errors, [])
}
for (const run of data.folioDelivery.results) {
  assert.equal(run.sameEntry, true)
  assert.equal(run.posts, 3)
  assert.deepEqual(run.problems, [])
  assert.deepEqual(
    run.stages.map((s) => [s.first, s.review, s.order, s.visibleHistory]),
    [
      [31000, 52000, true, [52000]],
      [31000, 55000, true, [52000, 55000]],
      [31000, 60000, true, [52000, 55000, 60000]],
      [32500, 32500, false, [52000, 55000, 60000]],
    ],
  )
}
for (const run of data.folioTouch.results) {
  assert.deepEqual(run.touch, ['touch', 'touch', 'touch'])
  assert.equal(run.history, true)
  assert.ok(run.picked.every((n) => n > 0 && n < 59))
  assert.deepEqual(run.issues, [])
}
for (const run of data.folioBrowser.results) {
  assert.deepEqual(run.problems, [])
  assert.ok(run.verified.some((label) => label.includes('eight groups')))
  assert.ok(run.verified.some((label) => label.includes('bulk clear')))
  assert.ok(run.verified.some((label) => label.includes('overlapping POSTs')))
}
for (const run of data.controllerBrowser.results) {
  assert.equal(run.delivery, 'WebSocket')
  assert.equal(run.commands, 'POST')
  assert.deepEqual(
    run.pricing.map((r) => [r.renderer, r.label, r.input, r.observed]),
    [
      ['React', '단가 변경', '1100', ['1,000원', '1,100원']],
      ['Vue', '단가 변경', '1000', ['1,100원', '1,000원']],
      ['Vue', '단가 조회', '1000', ['1,000원']],
    ],
  )
  assert.ok(run.pricing.every((row) => row.frames > 2))
}
for (const run of data.folioWorkers.results) {
  assert.deepEqual(run.loaded, ['/market/engine.wasm', '/pulse/engine.wasm', '/social/engine.wasm'])
  assert.deepEqual([run.orderKrw, run.afterCancelKrw, run.likes], [52000, 0, 1])
  assert.deepEqual(run.problems, [])
}
for (const [id, pkg] of Object.entries(data.folioWorkers.packages)) {
  assert.equal(pkg.version, manifest.modules[id].version)
  assert.equal(pkg.runs, pkg.cases * 6)
}
const roles = viewCases(['press'], [['press/read', load('press/read')]], 'read')
data.permissions = roles.map(({ row }) => row)
const { native, wasm } = data.controller.targets
assert.deepEqual(native.scores, wasm.scores)
for (const arm of Object.values(native.scores)) {
  assert.equal(arm.cases.length, data.permissions.length)
  assert.equal(arm.passed, arm.cases.filter((c) => c.display && c.offers && c.gate).length)
}
assert.deepEqual(data.controllerPolicy.projection.before, data.controllerPolicy.projection.after)
// Include only the verified local sample in the offline review. No proxy,
// credentials, external requests or private input are needed to view it.
const release = currentRelease(root + 'dist/public')
assert.equal(release.demo, true, 'Run npm run build:tools to restore the example release')
assert.equal(release.origin, 'https://relay.example')
assert.equal(digest(release.releaseId + '\n'), data.releaseBuild.hashes['public/current'])
data.publicationSummary = { release: release.releaseId, pages: {} }
for (const [path, page] of release.pages) {
  if (page.format !== 'html') continue
  const raw = (name) => release.files.get(path + name).toString()
  const doc = JSON.parse(raw('document.json'))
  audit(doc, release.files)
  assert.equal(doc.revision, page.revision)
  data.publicationSummary.pages[path] = {
    doc,
    html: raw(''),
    text: raw('document.txt'),
    markdown: raw('index.md'),
    structured: JSON.parse(raw('').match(/<script type="application\/ld\+json">([^<]*)<\/script>/)[1]),
  }
}
assert.equal(Object.keys(data.publicationSummary.pages).length, data.deployment.pages)
if (dir === resolve(root, 'evidence/studio')) data.additional = additional(data)
const [first, ...others] = data.studio.browsers
assert.ok(first?.equivalence?.channels.length === 5)
for (const browser of others) {
  assert.deepEqual(browser.responses, first.responses)
  assert.deepEqual(browser.equivalence, first.equivalence)
}
assert.equal(manifest.wireId, data.runtime.wireId, 'Build the matching sources first with npm run build:tools')
const baseline = read('scenarios')
const docs = names().map((id) => [id, load(id)])
assert.equal(baseline.cases, docs.length)
for (const id of Object.keys(manifest.modules)) requireCases(id, docs)
const pool = engines()
data.examples = []
data.inspections = []
data.formatted = []
try {
  // Compare the entire output, including the busy frame, then display only
  // the value and offers received by the renderer. drive() has verified the
  // per-instance revision prefix and removed it before comparison.
  for (const { scenario, row } of roles) {
    let observed
    for (const target of ['native', 'wasm']) {
      for (const channel of ['web', 'cli', 'mcp']) {
        const actual = await drive(pool, 'press', scenario, target, channel, row.grants)
        assert.equal(actual.diff, undefined)
        if (observed) assert.deepEqual(actual, observed)
        observed ??= actual
      }
    }
    const { views } = observed
    const [blank, busy, ready] = views
    assert.equal(views.length, 3)
    assert.equal(blank.busy, false)
    assert.equal(busy.busy, true)
    assert.deepEqual(busy.actions, [])
    assert.deepEqual(busy.rows, [])
    assert.equal(ready.busy, false)
    assert.equal(ready.protocol, 'relay.view/1')
    assert.deepEqual(
      ready.columns.map((c) => c.name),
      row.fields,
    )
    assert.deepEqual(
      ready.actions.map((a) => a.action),
      row.actions,
    )
    const wanted = Object.fromEntries(row.fields.map((k) => [k, scenario.expect.estimate[k]]))
    assert.deepEqual(ready.rows, [wanted])
    data.inspections.push(views)
    data.formatted.push(
      views.map((v) =>
        v.columns.map((col) => col.label + ' ' + display(v.lang, col.unit, v.rows[0][col.name])).join(' · '),
      ),
    )
  }
  for (const [i, [id, input]] of docs.entries()) {
    const { report, trace } = await verify(pool, input, ['native', 'wasm'])
    assert.ok(report.ok && report.runs === 6, id)
    assert.deepEqual(JSON.parse(JSON.stringify(report)), baseline.reports[i], id)
    data.examples.push({ id, input, trace })
  }
} finally {
  pool.close()
}
verifyIndex()
const template = readFileSync(root + 'docs/review.template.html', 'utf8')
const payload = JSON.stringify(data).replaceAll('<', '\\u003c')
writeFileSync(
  root + 'dist/review.html',
  template.replace('<!--PAYLOAD-->', () => payload),
)
console.log('dist/review.html · ' + baseline.cases + ' cases · ' + baseline.runs + ' comparisons')
