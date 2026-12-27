// Cross-check optional observations against the immutable main run. A clean
// product checkout needs no VM, video files, credentials or external services.
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const base = fileURLToPath(new URL('../../', import.meta.url))
const read = (path) => readFileSync(resolve(base, path))
const json = (path) => JSON.parse(read(path))
const main = (key) => json('evidence/folio/' + key + '.json')
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
export function additionalRuns(index) {
  const pins = json('evidence/folio-extra-index.json')
  if (index.source !== pins.source) return
  const requiredFiles = [
    ...['guard-comparison', 'experiments', 'linux'].map((name) => 'evidence/folio-' + name + '.json'),
    ...['fanout', 'authoring', 'transient', 'legibility', 'feed-overlap', 'price-comparison'].map(
      (name) => 'docs/folio-checks/' + name + '.mjs',
    ),
  ]
  assert.deepEqual(
    Object.keys(pins.files).sort(),
    requiredFiles.sort(),
    'Missing or extra experiment evidence',
  )
  for (const path of requiredFiles) assert.equal(sha(read(path)), pins.files[path], path)
  const linux = json('evidence/folio-linux.json')
  const lab = json('evidence/folio-experiments.json')
  const digest = createHash('sha256')
  for (const path of ['alternate.css', 'alternate.jsx', 'pair.mjs', 'serve.mjs', 'check.mjs'])
    digest.update(path).update(read('docs/renderer/' + path))
  const swapSource = digest.digest('hex')
  const names = ['chromium', 'firefox', 'webkit']
  for (const [data, list] of [
    [lab, ['chromium', 'webkit']],
    [linux, names],
  ]) {
    assert.equal(data.source, index.source)
    assert.equal(data.transient.ok, true)
    assert.deepEqual(
      data.transient.results.map((t) => t.name),
      list,
    )
    for (const s of data.transient.results) {
      assert.deepEqual(s.writes, [['market.adjust', 200]])
      assert.deepEqual(
        s.trials.map((t) => t.fault),
        ['none', 'blank', 'wrong', 'regress'],
      )
      assert.deepEqual(
        s.trials.map((t) => t.changed),
        [
          [2, '31,000원'],
          [2, ''],
          [2, '28,000원'],
          [1, '31,000원'],
        ],
      )
      assert.deepEqual(
        s.trials.map((t) => t.finding),
        [null, 'seoyun/shop/2 torn DOM', 'seoyun/shop/2 torn DOM', 'shop blank or rolled back from 2 to 1'],
      )
      for (const trial of s.trials) {
        assert.deepEqual(trial.before, [2, '31,000원'])
        assert.deepEqual(trial.final, trial.before)
      }
    }
    assert.equal(data.authoring.ok, true)
    const outcomes = data.authoring.results.map(
      ({ id, name, runs, disagreements, firstDifference: d, changed, only, restoredCases }) => {
        assert.equal(changed, 'engine/features/' + id + '/mod.rs')
        assert.deepEqual(only, [
          'contract.json',
          'mod.rs',
          'views.json',
          ...(id === 'pulse' ? ['fixture.json'] : []),
          'cases/' + name + '.json',
        ])
        assert.equal(restoredCases, id === 'market' ? 8 : 5)
        assert.equal(runs, 3)
        assert.equal(disagreements, 0)
        return [id, name, d.path, d.expected, d.actual]
      },
    )
    assert.deepEqual(outcomes, [
      ['market', 'free', '$.expect.storefront.products[0].lineKrw', 56000, 28000],
      ['market', 'order', '$.expect.storefront.orders[0].canCancel', false, true],
      ['pulse', 'read', '$.expect.report.requestCount', 7, 3],
      ['pulse', 'read', '$.expect.report.actionCount', 2, 7],
      ['social', 'read', '$.expect.timeline.posts[0].canDelete', true, false],
      ['social', 'read', '$.expect.timeline.posts[0].liked', false, true],
    ])
    assert.equal(data.legibility.ok, true)
    for (const name of list) {
      const checks = data.legibility.results.filter((r) => r.name === name)
      assert.deepEqual(
        checks.map((r) => [r.width, r.paused]),
        [
          [1536, false],
          [1536, true],
          [390, false],
          [390, true],
        ],
      )
      for (const row of checks) {
        assert.ok(row.labels >= row.reviewed && row.axis >= 8 && Math.min(...row.ratios) >= 4.5)
        assert.deepEqual([row.unresolved, row.geometry, row.violations], [[], [], []])
      }
    }
    assert.equal(data.swap.source, swapSource)
    assert.deepEqual(
      data.swap.results.map((s) => s.name),
      list,
    )
    for (const run of data.swap.results) {
      assert.deepEqual([run.logs.length, run.sent.length, run.writes, run.switches.length], [6, 11, 6, 16])
      assert.deepEqual(
        run.switches.filter((s) => s.busy),
        [{ key: 'shop', dest: 'React', busy: true }],
      )
      assert.ok(run.logs.every((item) => item.sockets === 1))
      assert.deepEqual(
        [run.orderKrw, run.afterCancelKrw, run.stock, run.posts, run.issues],
        [52000, 0, [84, 72], 4, []],
      )
    }
    assert.deepEqual(
      data.fanout.results.map((r) => [r.target, r.subscriptions]),
      [
        ['native', 9],
        ['native', 36],
        ['wasm', 9],
        ['wasm', 36],
      ],
    )
    for (const r of data.fanout.results) {
      assert.deepEqual(
        [r.storedWrites, r.orders, r.cancelled, r.remaining, r.posts, r.actions, r.revenueKrw],
        [36, 6, 6, 84, 9, 18, 0],
      )
      assert.equal(r.observations, 18 * r.subscriptions)
      assert.equal(r.commandSessions, 6)
      assert.deepEqual(
        r.checkpoints.map((p) => p.version),
        Array.from({ length: 18 }, (_, i) => 3 + i * 2),
      )
    }
  }
  assert.deepEqual(linux.folioChecks.integration.passed, main('folioChecks').integration.passed)
  assert.equal(linux.folioChecks.go.passes, 24)
  assert.deepEqual(linux.folioPaths, main('folioPaths'))
  assert.deepEqual(linux.folioTour.commits, main('folioTour').commits)
  assert.deepEqual(linux.folioTour.clientErrors, [])
  assert.equal(linux.folioTour.observers.length, 9)
  for (const name of names) {
    const screens = linux.folioTour.observers.filter((r) => r.name === name)
    assert.deepEqual(
      screens.map((r) => r.screen),
      ['shop', 'live', 'feed'],
    )
    for (const { rows } of screens)
      for (let i = 1; i < rows.length; i++) assert.ok(rows[i][0] >= rows[i - 1][0])
    const values = screens[1].rows.map((r) => r[2])
    assert.deepEqual(
      values.filter((v, i) => v !== values[i - 1]),
      [0, 52000, 87000, 116000, 87000],
    )
    assert.deepEqual(screens[1].rows.at(-1).slice(1), [2, 87000, 6])
    assert.deepEqual(screens[2].rows.at(-1).slice(1), [5, 2, 2])
  }
  for (const key of [
    'folioDelivery',
    'folioTouch',
    'folioWorkers',
    'folioBrowser',
    'folioTabs',
    'controllerBrowser',
  ]) {
    assert.equal(linux[key].ok, true)
    assert.deepEqual(
      linux[key].results.map((r) => r.name),
      names,
    )
  }
  for (const r of linux.folioBrowser.results) {
    assert.deepEqual(r.problems, [])
    assert.equal(r.layouts.length, 33)
    assert.ok(r.audits.every((v) => v.violations.length === 0))
    assert.deepEqual(r.verified, main('folioBrowser').results[0].verified)
  }
  for (const r of linux.folioTouch.results) {
    assert.deepEqual(r.issues, [])
    assert.ok(r.history && r.picked.every((i) => i > 0 && i < 59))
  }
  for (const r of linux.folioWorkers.results)
    assert.deepEqual(
      [r.loaded.length, r.orderKrw, r.afterCancelKrw, r.likes, r.problems],
      [3, 52000, 0, 1, []],
    )
  for (const r of linux.folioTabs.results)
    assert.deepEqual(
      [r.tabs, r.amountKrw, r.oldReceipt.confirmed, r.expiryThenReconnect, r.errors],
      [8, 52000, true, true, []],
    )
  for (const r of linux.folioDelivery.results) {
    assert.equal(r.sameEntry, true)
    assert.deepEqual(r.stages, main('folioDelivery').results[0].stages)
  }
  const omitTimes = (arr) => arr.map(({ ms, ...x }) => x)
  assert.deepEqual(omitTimes(linux.folioLedger.results), omitTimes(main('folioLedger').results))
  assert.equal(linux.folioCompetition.results.length, 4)
  for (const r of linux.folioCompetition.results) {
    assert.deepEqual(r.orderReadouts.map((q) => q.status).sort(), [200, 409, 409])
    assert.ok(r.orderReadouts.every((q) => q.historyDialog === (q.status === 200)))
    assert.deepEqual([r.cancel.stock, r.cancel.revenue, r.errors], [[84, 1], 0, []])
  }
  for (const r of linux.controllerBrowser.results) {
    assert.deepEqual(
      r.pricing.map((z) => z.observed),
      [['1,000원', '1,100원'], ['1,100원', '1,000원'], ['1,000원']],
    )
    assert.deepEqual(
      [r.quote, r.receipt, r.revertedPublic, r.switchExtraReads],
      [[28060, 28360], 28360, 28060, 0],
    )
  }
  assert.equal(lab.firstRun.ok, true)
  for (const row of lab.firstRun.results.slice(1))
    assert.deepEqual(row.verification, { steps: 13, activeOrders: 2, revenueKrw: 87000, interactions: 6 })
  const { before, after } = lab.price
  assert.ok(before.events.some((e) => !e.inputs.length) && before.events.some((e) => !e.displayed.length))
  for (const r of [before, after]) assert.deepEqual(r.requests, ['rates.read', 'rates.change'])
  assert.ok(after.events.every((e) => e.inputs[1] === '1100' && e.same && e.displayed.length === 2))
  assert.deepEqual(
    after.events.map((e) => e.displayed),
    [
      ['b', '1,000원'],
      ['b', '1,100원'],
    ],
  )
  assert.equal(before.edit, false)
  assert.equal(after.edit, true)
  assert.equal(
    lab.competitionBefore.orderReadouts.filter((r) => r.status === 409 && r.historyDialog).length,
    2,
  )
  for (const result of [lab.feed.before, lab.feed.after]) {
    assert.deepEqual(result.writes, [200, 200])
    assert.equal(result.visibleArticles, 5)
    assert.equal(result.lost, 1)
  }
  const [bad, good] = [lab.feed.before, lab.feed.after]
  assert.deepEqual(bad.phases, good.phases)
  assert.deepEqual([bad.completed, bad.acknowledged, good.completed, good.acknowledged], [5, 7, 5, 5])
  assert.ok(bad.typed && bad.acknowledged !== bad.completed && bad.status === 'TRANSPORT')
  assert.ok(!good.typed && good.acknowledged === good.completed && good.status === 'OK')
  assert.deepEqual(
    lab.priorPolicy.results.map((r) => r.post),
    [[200], [409], [409], [200]],
  )
  assert.deepEqual(
    lab.upgrade.records.map((r) => r.stored),
    [[52000], [52000, 55000], [52000, 55000]],
  )
  return { lab, linux }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // This appendix records the previous product. Do not verify a different
  // source and then present it as evidence for the old measurements.
  const revision = '4d90451a17f7dd3f5befa213a943a322aaa886b8'
  execFileSync(
    'git',
    ['diff', '--exit-code', '--quiet', revision, '--', 'evidence/folio*', 'docs/renderer'],
    { cwd: base },
  )
  const dir = mkdtempSync(resolve(tmpdir(), 'kkwari-live-review-'))
  try {
    const input = execFileSync('git', ['archive', '--format=tar', revision], {
      cwd: base,
      maxBuffer: 64 * 1024 * 1024,
    })
    execFileSync('tar', ['-xf', '-'], { cwd: dir, input })
    execFileSync(process.execPath, ['scripts/evidence.mjs', '--check'], { cwd: dir, stdio: 'inherit' })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  const verified = additionalRuns(main('index'))
  assert.ok(verified, 'No supplemental run for this product source')
  console.log(
    JSON.stringify({
      ok: true,
      historical: 'relay-live-v1',
      linux: verified.linux.folioBrowser.results.map((r) => r.name),
      swap: verified.lab.swap.results.length + verified.linux.swap.results.length,
      paths: verified.linux.folioPaths.paths.length,
      detectedRules: verified.lab.authoring.results.length,
      transientTrials: verified.lab.transient.results[0].trials.length,
      comparisonsPer36Subscriptions: verified.lab.fanout.results.find((r) => r.subscriptions === 36)
        .observations,
    }),
  )
}
