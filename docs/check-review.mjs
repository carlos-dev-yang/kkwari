// The review document must work offline. A downloaded example must also
// work as a fresh, six-way CLI replay.
import { probeFilm } from './folio-checks/probe-film.mjs'
import { launch } from '../scripts/browser.mjs'
import { root } from '../node/paths.mjs'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const json = (...args) => JSON.parse(execFileSync(root + 'kkwari', args))
const cases = json('scenarios')
const stored = JSON.parse(
  readFileSync(root + 'dist/review.html', 'utf8').match(
    /<script id="data" type="application\/json">([\s\S]+?)<\/script>/,
  )[1],
)
const probes = stored.mutations.probes
for (const name of (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')) {
  const browser = await launch(name)
  try {
    const page = await browser.newPage({ locale: 'ko-KR', viewport: { width: 1366, height: 900 } })
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror', (err) => errors.push(err.message))
    page.on('request', (req) => {
      if (/^https?:/i.test(req.url())) errors.push(req.url())
    })
    page.on('console', (msg) => {
      if (['warning', 'error'].includes(msg.type())) errors.push(msg.text())
    })
    const byId = (id) => page.locator('#' + id)
    const fits = async () =>
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    const shot = async (id) => {
      if (process.env.KKWARI_SCREENSHOTS && name === 'chromium')
        await page.screenshot({
          path: process.env.KKWARI_SCREENSHOTS + '/report-' + id + '.png',
          caret: 'initial',
        })
    }
    await page.goto(pathToFileURL(root + 'dist/review.html').href)
    await byId('panel-folio').waitFor()
    if (stored.film) await probeFilm(page, shot)
    if (stored.crossChecks) {
      await byId('bugChoice').waitFor()
      assert.match(await byId('issueTable').innerText(), /입력란 사라짐\s+1,100 유지/)
      await byId('bugChoice').selectOption('order')
      assert.match(await byId('issueTable').innerText(), /2곳\s+0곳/)
      await byId('bugChoice').selectOption('post')
      assert.match(await byId('issueTable').innerText(), /겨울 전시의 첫 소식\s+비어 있음/)
      assert.match(await byId('issueTable').innerText(), /#7 · 조회 오류\s+#5 · 저장 완료/)
      assert.equal(await byId('swapResults').locator('tbody tr').count(), 5)
      assert.match(await byId('parallelNote').innerText(), /648개/)
      await byId('faultTrial').locator('summary').click()
      assert.equal(await byId('flickerTable').locator('tbody tr').count(), 4)
      assert.match(await byId('flickerTable').innerText(), /빈칸 #2\s+31,000원 #2\s+금액 오류/)
      assert.match(await byId('flickerTable').innerText(), /순번 오류/)
      await byId('faultTrial').locator('summary').click()
      assert.equal(await byId('faultDiffs').locator('tbody tr').count(), 6)
      assert.match(await byId('faultDiffs').innerText(), /lineKrw\s+56000\s+28000/)
      await byId('fixes').evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await shot('diagnosis')
      await byId('bugChoice').selectOption('price')
      await page.evaluate(() => scrollTo(0, 0))
    }
    assert.equal(await byId('folioCommit').inputValue(), '13')
    assert.match(await byId('folioScreenLog').innerText(), /116,000원/)
    assert.match(await byId('folioScreenLog').innerText(), /순환 품절/)
    await byId('folioNext').click()
    assert.equal(await byId('folioCommit').inputValue(), '14')
    assert.match(await byId('folioComparison').innerText(), /market.cancel/)
    assert.match(await byId('folioScreenLog').innerText(), /87,000원/)
    assert.doesNotMatch(await byId('folioScreenLog').innerText(), /품절/)
    await shot('cancel')
    await byId('folioPrev').click()
    assert.equal(await byId('folioCommit').inputValue(), '13')
    assert.equal(await byId('folioCommit').locator('option').count(), stored.folioTour.changes + 1)
    assert.equal(await byId('watchSet').isVisible(), Boolean(stored.crossChecks))
    const sets = [[null, stored.folioTour.observers]]
    if (stored.crossChecks) {
      assert.equal(await byId('watchLinux').getAttribute('aria-pressed'), 'true')
      sets.splice(
        0,
        1,
        ['watchMac', stored.folioTour.observers],
        ['watchLinux', stored.crossChecks.linux.folioTour.observers],
      )
    }
    for (let n = 1; n <= 17; n++) {
      await byId('folioCommit').selectOption(String(n))
      for (const [key, observed] of sets) {
        if (key) {
          await byId(key).click()
          assert.equal(await byId(key).getAttribute('aria-pressed'), 'true')
          assert.equal(await byId('folioCommit').inputValue(), String(n))
        }
        await fits()
        const rows = byId('folioScreenLog').locator('tbody tr')
        assert.equal(await rows.count(), observed.length / 3)
        for (let i = 0; i < observed.length / 3; i++) {
          const [cart, live, feed] = observed
            .slice(i * 3, i * 3 + 3)
            .map((x) => x.rows.findLast((v) => v[0] <= n))
          const values = await rows.nth(i).locator('td').allTextContents()
          assert.ok(values[0].includes(observed[3 * i].name))
          assert.ok(values[1].startsWith(cart[1].toLocaleString('ko-KR') + '원'))
          assert.ok(values[2].startsWith(live[2].toLocaleString('ko-KR') + '원'))
          assert.ok(values[3].startsWith('글 ' + feed[1] + '건'))
          for (const [j, v] of [cart, live, feed].entries()) assert.ok(values[j + 1].endsWith('#' + v[0]))
        }
      }
    }
    assert.equal(await byId('folioNext').isDisabled(), true)
    assert.equal(await byId('folioRace').inputValue(), '1')
    assert.equal(await byId('folioRace').locator('option').count(), 4)
    for (const [i, set] of stored.folioCompetition.results.entries()) {
      await byId('folioRace').selectOption(String(i))
      const people = byId('folioRaceTable').locator('tbody tr')
      assert.equal(await people.count(), 3)
      for (const [n, row] of set.orderReadouts.entries()) {
        const shown = await people.nth(n).innerText()
        assert.ok(shown.includes(row.name) && shown.includes(row.cart))
        assert.match(shown, row.status === 200 ? /200 접수.*주문 1건/ : /409 거절.*열리지 않음/)
      }
      assert.match(await byId('folioRaceSummary').innerText(), /54,000원.*취소.*0원/)
    }
    await byId('folioRace').selectOption('1')
    await page.evaluate(() => scrollTo(0, 0))
    assert.match(await byId('folioLedger').innerText(), /1,083,000원/)
    const durations = [
      stored.folioCost.ms.single,
      stored.folioCost.ms.ackWithReaders,
      stored.folioCost.ms.allReaders,
      ...stored.folioRender.results.map((r) => r.dom),
    ]
    const rows = byId('arrival').locator('tbody tr')
    assert.equal(await rows.count(), durations.length)
    for (const [i, time] of durations.entries()) {
      const cells = await rows.nth(i).locator('td').allTextContents()
      assert.deepEqual(cells.slice(1), [String(time.n), time.p50.toFixed(2), time.p95.toFixed(2)])
    }
    assert.match(await byId('folioTouch').innerText(), /통과/)
    assert.match(await byId('folioDelivery').innerText(), /52,000원 → 55,000원/)
    assert.match(await byId('folioDelivery').innerText(), /52,000원 · 55,000원 · 60,000원/)
    assert.match(await byId('folioDeliveryNote').innerText(), /32,500원/)
    await byId('folioCommit').selectOption('13')
    await byId('link-controller').click()
    await byId('panel-controller').waitFor()
    assert.equal(await byId('policy').inputValue(), '3')
    assert.equal(await byId('samplePhase').inputValue(), '2')
    await shot('controller')
    await byId('link-folio').click()
    await byId('panel-folio').waitFor()
    await shot('folio')
    assert.equal(await byId('folioCall').locator('option').count(), stored.folioPaths.requests.length)
    assert.equal(await byId('folioViews').locator('tbody tr').count(), stored.folioBrowser.results.length)
    assert.equal(
      await byId('folioPrice').locator('tbody tr').count(),
      3 * stored.controllerBrowser.results.length,
    )
    assert.match(await byId('folioPrice').innerText(), /1,000원 → 1,100원/)
    assert.equal(await byId('folioWorkers').locator('tbody tr').count(), stored.folioWorkers.results.length)
    assert.match(await byId('folioWorkers').innerText(), /52,000원\s+0원/)
    assert.match(await byId('folioTotals').innerText(), /87,000원.*6건/)
    assert.match(await byId('folioHistory').innerText(), /31건.*30건/)
    assert.match(await byId('folioTransition').innerText(), /marketSaving.*marketUnknown.*TRANSPORT/)
    const request = async () => JSON.parse(await byId('folioRequest').textContent()).request
    const order = await request()
    assert.equal(order.body.dueKrw, 52000)
    await byId('folioCall').selectOption('4')
    assert.equal((await request()).body.reference, order.body.reference)
    for (const [i, req] of stored.folioPaths.requests.entries()) {
      await byId('folioCall').selectOption(String(i))
      assert.deepEqual(await request(), req)
      assert.ok((await byId('folioRoute').innerText()).includes(req.path))
    }
    await byId('panel-folio').getByText('연속 단가 변경', { exact: true }).click()
    await byId('panel-run').waitFor()
    assert.equal(await byId('case').inputValue(), 'rates/continuous')
    await byId('link-controller').click()
    await byId('panel-controller').waitFor()
    assert.match(await byId('repricing').innerText(), /28,060원.*28,360원.*28,060원.*28,360원/)
    assert.equal(
      await page.locator('#controllerClients tbody tr').count(),
      stored.controllerBrowser.results.length,
    )
    assert.match(await byId('blockedPublication').innerText(), /CONTRACT_MISMATCH[\s\S]*PRIVATE_FIELD/)
    assert.equal(await byId('stockRecheck').isVisible(), Boolean(stored.stockPolicy))
    if (stored.stockPolicy) assert.match(await byId('stockRecheck').textContent(), /66회/)
    assert.equal(await byId('httpEvents').isVisible(), Boolean(stored.controllerHttp))
    if (stored.controllerHttp) {
      assert.match(await byId('httpGuard').textContent(), /409.*STALE_VIEW/)
      const cells = await byId('httpStages').locator('tbody td').allTextContents()
      assert.deepEqual(
        cells.filter((_, i) => i % 4 === 3),
        ['기준', '2/5', '0/5', '2/5'],
      )
      assert.deepEqual(cells.slice(-3), ['28,060원', '28,360원', '2/5'])
    }
    assert.equal(await byId('policyPair').isVisible(), Boolean(stored.controllerPair))
    if (stored.controllerPair) {
      for (const arm of ['B+', 'C']) {
        const seconds = (stored.controllerPair[arm].cost.p50 / 1000).toFixed(2) + '초'
        assert.ok((await byId('policyPair').textContent()).includes(seconds))
      }
    }
    assert.equal(await page.locator('#policy option').count(), stored.permissions.length)
    await byId('received').locator('summary').click()
    for (const [i, p] of stored.permissions.entries()) {
      await byId('policy').selectOption(String(i))
      for (const phase of [0, 1, 2]) {
        await byId('samplePhase').selectOption(String(phase))
        const v = JSON.parse(await byId('policyReceived').textContent())
        assert.deepEqual(v, stored.inspections[i][phase])
        assert.equal(v.busy, phase === 1)
        assert.equal(v.revision, String(phase + 1))
        if (phase === 2) {
          assert.equal(v.rows[0].totalKrw, 19060)
          assert.match(await byId('policyLabels').textContent(), /101부.+2도.+61장.+122회.+2팩.+19,060원/)
        } else assert.doesNotMatch(await byId('policyLabels').textContent(), /19,060원|공급사/)
        if (phase === 1) assert.equal(await byId('policyActions').textContent(), '현재 가능한 명령 없음')
      }
      assert.deepEqual(JSON.parse(await byId('policyExpected').textContent()), p)
      assert.equal(await byId('policyActions').textContent(), p.actions.join('  /  '))
      assert.equal(
        (await byId('policyLabels').textContent()).includes('공급사'),
        p.fields.includes('vendorId'),
      )
      const cells = await page.locator('#approaches tbody td').allTextContents()
      for (const [j, arm] of Object.values(stored.controller.targets.native.scores).entries()) {
        const r = arm.cases[i]
        assert.deepEqual(cells.slice(j * 5 + 1, j * 5 + 5), [
          ...[r.display, r.offers, r.gate].map((v) => (v ? '일치' : '차이')),
          arm.passed + '/' + arm.total,
        ])
      }
    }
    await byId('received').locator('summary').click()
    await byId('panel-controller').getByText('단가 변경 응답 유실 추적').click()
    await byId('panel-run').waitFor()
    assert.equal(await byId('case').inputValue(), 'rates/lost')
    assert.equal(await byId('phase').textContent(), 'rateUnknown')
    await byId('link-publication').click()
    await byId('panel-publication').waitFor()
    assert.equal(await byId('publicPath').inputValue(), '/print/')
    await byId('link-run').click()
    await byId('case').waitFor()
    const original = await byId('case').inputValue()
    assert.equal(await page.locator('#case option').count(), cases.length)
    await fits()
    await shot('trace')
    const [file] = await Promise.all([page.waitForEvent('download'), byId('save').click()])
    const report = json('replay', await file.path(), '--json')
    assert.equal(report.ok, true)
    assert.equal(report.runs, 6)
    for (const id of cases) {
      await byId('case').selectOption(id)
      await page.waitForFunction(
        (id) => document.getElementById('command').textContent === './kkwari verify ' + id + ' --json',
        id,
      )
      const last = page.locator('#steps a').last()
      const expected = await last.locator('code').innerText()
      await last.click()
      await page.locator('#steps li:last-child a[aria-current]').waitFor()
      assert.equal(await byId('phase').textContent(), expected)
      assert.equal(JSON.parse(await byId('view').textContent()).phase, expected)
    }
    const linkedStep = await page.locator('#steps a[aria-current]').getAttribute('href')
    await page.waitForFunction((step) => location.hash === step, linkedStep)
    await byId('link-defect').click()
    await byId('probe').waitFor()
    assert.equal(await page.locator('#types tbody tr').count(), 9)
    await shot('defect')
    for (const [i, probe] of probes.entries()) {
      await byId('probe').selectOption(String(i))
      await page.waitForFunction(
        (text) => document.getElementById('diagnostic').textContent === text,
        JSON.stringify(probe.diagnostic, null, 2),
      )
    }
    await page.waitForFunction((n) => location.hash === '#defect/' + n, probes.length - 1)
    // Selecting faster than a browser permits navigation must still update
    // the details in the same event, even for neighboring, similar diagnoses.
    const before = await page.evaluate(() => history.length)
    const sampled = await page.evaluate(() => {
      const selector = document.getElementById('probe')
      const diagnostic = document.getElementById('diagnostic')
      return Array.from({ length: 4 * selector.options.length }, (_, n) => {
        selector.value = String((n + 1) % selector.options.length)
        selector.dispatchEvent(new Event('change', { bubbles: true }))
        return diagnostic.textContent
      })
    })
    for (const [n, result] of sampled.entries())
      assert.equal(result, JSON.stringify(probes[(n + 1) % probes.length].diagnostic, null, 2))
    await page.waitForFunction(() => location.hash === '#defect/0')
    assert.equal(await page.evaluate(() => history.length), before)
    await byId('probe').selectOption('1')
    await byId('link-studio').click()
    await byId('panel-studio').waitFor()
    assert.equal(await page.locator('#agents tbody tr').count(), 4)
    assert.equal(await page.locator('#studioTimes tbody tr').count(), 4)
    assert.match(await byId('sameTotal').textContent(), /28,060원/)
    assert.equal(JSON.parse(await byId('sameTrace').textContent()).trace.length, 5)
    await byId('panel-studio').getByText('저장 응답 유실 추적').click()
    await page.waitForFunction(() => document.getElementById('phase').textContent === 'pressUnknown')
    await byId('link-publication').click()
    await byId('panel-publication').waitFor()
    assert.equal(await page.locator('#publicPath option').count(), 5)
    assert.equal(await page.locator('#originTimes tbody tr').count(), 6)
    assert.deepEqual(await page.locator('#publicationGrowth tbody tr td:first-child').allTextContents(), [
      '5',
      '105',
      '505',
      '1,005',
    ])
    assert.equal(
      new Set(await page.locator('#publicationGrowth tbody tr td:last-child').allTextContents()).size,
      1,
    )
    assert.match(await byId('publicReaders').innerText(), /마지막 정상 값/)
    assert.match(await byId('growthMethod').innerText(), /끊어진 링크/)
    assert.equal(await byId('additionalChecks').isVisible(), Boolean(stored.additional))
    if (stored.additional) {
      assert.equal(await page.locator('#stockTable tbody tr').count(), 7)
      assert.match(await byId('independentFinding').textContent(), /4개일 때 0개/)
      assert.match(await byId('policyCost').textContent(), /66회/)
      assert.match(await byId('markupChecks').innerText(), /HTML 29개/)
      assert.match(await byId('pageMetrics').innerText(), /LCP 중앙값/)
      assert.match(await byId('otherBrowser').innerText(), /Firefox 153/)
      assert.match(await byId('binaryTransfer').innerText(), /996회/)
      const evidence = JSON.parse(await byId('publicEvidence').textContent())
      assert.equal(evidence.additional.linux.release, stored.publicationSummary.release)
    }
    assert.equal(await page.locator('#publishedFacts tbody tr').count(), 8)
    assert.match(await byId('representation').innerText(), /28,060원/)
    await byId('publicFormat').selectOption('doc')
    const firstDoc = JSON.parse(await byId('representation').textContent())
    assert.deepEqual(
      firstDoc.rows.map((r) => r.totalKrw),
      [19060, 28060],
    )
    for (const path of ['/', '/en/', '/en/print/', '/workshops/poster/', '/print/']) {
      await byId('publicPath').selectOption(path)
      await byId('publicFormat').selectOption('doc')
      const doc = JSON.parse(await byId('representation').textContent())
      assert.equal(doc.url, 'https://relay.example' + path)
      assert.equal(await byId('publicTitle').innerText(), doc.title)
      assert.equal(JSON.parse(await byId('documentProof').textContent()).revision, doc.revision)
      for (const format of ['html', 'structured', 'markdown', 'text']) {
        await byId('publicFormat').selectOption(format)
        const text = await byId('representation').textContent()
        assert.ok(text.includes(doc.title))
        if (format === 'structured') assert.equal(JSON.parse(text).url, doc.url)
        else assert.ok(text.includes(doc.revision))
      }
    }
    await page.setViewportSize({ width: 1366, height: 900 })
    await shot('publication')
    for (const width of [1366, 860, 390, 320]) {
      await page.setViewportSize({ width, height: 820 })
      for (const id of ['controller', 'folio', 'timing', 'studio', 'publication', 'run', 'defect']) {
        await byId('link-' + id).click()
        await byId('panel-' + id).waitFor()
        await fits()
        if (id === 'folio' && width === 390) await shot('folio-mobile')
        if (id === 'folio' && stored.film) {
          await byId('player').locator('summary').click()
          await fits()
          await byId('player').locator('summary').click()
        }
        if (id === 'folio' && stored.crossChecks) {
          for (const kind of ['post', 'order', 'price']) {
            await byId('bugChoice').selectOption(kind)
            await fits()
          }
        }
        if (id === 'controller' && width === 390) await shot('controller-mobile')
        if (id === 'timing' && width === 1366) await shot('timing')
        if (id === 'studio' && width === 1366) await shot('studio')
      }
    }
    assert.deepEqual(errors, [])
    console.log(
      name,
      browser.version(),
      'PASS ·',
      cases.length,
      'cases ·',
      probes.length,
      'probes · offline ·',
      original,
      report.runs,
      'comparisons',
    )
  } finally {
    await browser.close()
  }
}
