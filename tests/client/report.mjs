// Read the exported file with no site or backend. Check every shown rank
// directly against raw observations, not the generator’s summary function.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { root } from '../../node/paths.mjs'
import { launch } from '../../scripts/browser.mjs'
const archive = process.argv.includes('--archive')
const url = pathToFileURL(
  join(root, archive ? 'dist/client-report-archive.html' : 'dist/client-report.html'),
).href
const axe = readFileSync('node_modules/axe-core/axe.min.js', 'utf8')
const dir = process.env.KKWARI_SCREENSHOTS && join(process.env.KKWARI_SCREENSHOTS, archive ? 'archive' : '.')
const expected = []
const matrix = archive ? null : JSON.parse(readFileSync(root + 'evidence/client-current/matrix.json'))
async function checkScope(page) {
  const limits = await page.locator('#limits').innerText()
  if (archive) {
    assert.match(limits, /2건 실패/)
    assert.match(limits, /64번째/)
    return
  }
  assert.match(limits, /782673b/)
  assert.match(limits, /64번째[^.]*8초/)
  assert.match(limits, /엔진 실행과 서버 요청은 모두 0건/)
  assert.match(limits, /favicon\.ico/)
  assert.match(limits, /시험 프로세스의 창 애니메이션만/)
  assert.match(limits, /WKWebView[^.]*90회/)
  const runs = await page.locator('#runs').innerText()
  assert.match(runs, /38개 검사 묶음/)
  assert.deepEqual(matrix.results.map((b) => [b.name, b.isolated]), [
    ['chromium', false], ['webkit', false], ['firefox', true], ['headless', false],
  ])
  const labels = { chromium: 'Chromium', webkit: 'WebKit', firefox: 'Firefox' }
  let rows = 0
  for (const batch of matrix.results.slice(0, 3)) {
    const count = Object.values(batch.data).reduce((n, group) => n + group.results[0].pages.length, 0)
    assert.equal(count, batch.rows)
    assert.ok(runs.includes(labels[batch.name] + ' ' + count + '건'))
    rows += count
  }
  assert.ok(runs.includes('검사 결과는 총 ' + rows + '건'))
  assert.doesNotMatch(runs, /개 페이지를 열었다/)
  assert.match(await page.locator('#consistency').innerText(), /HTTP 409 · 저장 0건/)
  const transitions = matrix.results.slice(0, 3).flatMap((batch) => batch.data['sdk-compat'].results[0].outcomes)
  const sdk = await page.locator('#sdk').innerText()
  assert.equal(transitions.length, 6)
  assert.ok(sdk.includes('불러오기 순서별 검사 ' + transitions.length + '건'))
  assert.ok(sdk.includes('장바구니 변경 ' + transitions.reduce((n, r) => n + r.actions['PUT /v1/cart'], 0) + '회'))
  assert.ok(sdk.includes('종료 후 추가 요청 ' + transitions.reduce((n, r) => n + r.requestsAfterEnd, 0) + '건'))
  assert.ok(sdk.includes('확인된 결과 ' + transitions.filter((r) => r.after.accepted && !r.after.current).length + '건'))
  const experiment = await page.locator('#experiment').innerText()
  assert.match(experiment, /36회.+32회.+1건씩.+4회.+2건씩.+총 40건/)
  assert.doesNotMatch(experiment, /36회 모두 저장 결과가 일치/)
  const load = (name) => JSON.parse(readFileSync(root + 'evidence/client-current/' + name + '.json'))
  const interrupted = load('comparison').runs.flatMap((r) => r.after200).length
  assert.ok(experiment.includes('HTTP 200 이후 중단으로 기록한 요청은 ' + interrupted + '건'))
  const prior = ['a34', 'a36', 'i18', 'i27'].flatMap((key) => {
    const { phases } = load('mobile-' + key)
    return phases.slice(0, phases.indexOf('started')).filter((step) => step === 'background')
  })
  assert.ok((await page.locator('#mobile').innerText()).includes('시작 전에 끝난 기기 전환은 ' + prior.length + '회'))
  assert.match(await page.locator('#mobile h2').innerText(), /가상 기기/)
  assert.equal(await page.locator('#mobile li').count(), 4)
  assert.match(limits, /Firefox는 임시 앱/)
  assert.match(limits, /실제 Safari와 모바일 실기기/)
  assert.match(limits, /이전 멈춤의 원인은 확정하지 못했다/)
  assert.equal(await page.locator('footer a').getAttribute('href'), 'client-report-archive.html')
}
for (const os of archive ? ['mac', 'linux'] : ['mac']) {
  const deliveries = archive
    ? JSON.parse(readFileSync(root + 'evidence/client/' + os + '-delivery.json')).data.latency.results
    : matrix.results.filter((r) => r.name !== 'headless').flatMap((r) => r.data.latency.results)
  for (const { name, rows } of deliveries) {
    for (const via of ['ws', 'sse']) {
      const sorted = rows
        .filter((r) => r.via === via)
        .map((r) => [r.socket, r.stream, r.sender].sort((a, b) => b - a)[0])
        .sort((a, b) => a - b)
      assert.equal(sorted.length, 36)
      expected.push({ key: [os, name, via].join('-'), median: sorted[17], high: sorted[34] })
    }
  }
}
const results = []
for (const name of (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')) {
  const browser = await launch(name)
  try {
    const p = await browser.newPage({ reducedMotion: 'reduce' })
    const plain = await browser.newPage({ javaScriptEnabled: false })
    const issues = []
    for (const page of [plain, p]) {
      page.on('request', (r) => {
        if (r.url() !== url) issues.push(r.url())
      })
      page.on('pageerror', (e) => issues.push(e.message))
    }
    try {
      await plain.goto(url)
      assert.equal(await plain.locator('tbody tr').count(), expected.length)
      await plain.locator('summary').first().click()
      await plain.locator('details[open] dl').first().waitFor()
      assert.ok(await plain.locator('#limits .warning').isVisible())
      await checkScope(plain)
    } finally {
      await plain.close()
    }
    await p.goto(url)
    assert.equal(await p.locator('script').count(), 0)
    assert.equal(expected.length, archive ? 10 : 6)
    assert.equal(await p.locator('tbody tr').count(), expected.length)
    assert.equal(await p.locator('details').count(), expected.length / 2)
    await checkScope(p)
    const scale = Number(await p.locator('table').getAttribute('data-scale'))
    for (const item of expected) {
      const row = p.locator('[data-sample="' + item.key + '"]')
      const cells = await row.locator('td').allTextContents()
      assert.deepEqual(cells.slice(-2), [item.median.toFixed(1), item.high.toFixed(1)])
      const values = await row.locator('.track').evaluate((track) => {
        const width = (e) => e.getBoundingClientRect().width
        return [
          width(track.querySelector('i')) / track.clientWidth,
          width(track.querySelector('b')) / track.clientWidth,
        ]
      })
      assert.ok(
        Math.abs(values[0] - item.high / scale) < 0.012 && Math.abs(values[1] - item.median / scale) < 0.012,
      )
    }
    await p.evaluate(axe)
    const bounds = async () =>
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
    const sizes = [320, 390, 768, 1280]
    for (const width of sizes) {
      await p.setViewportSize({ width, height: width < 480 ? 800 : 960 })
      await bounds()
      assert.equal(await p.locator('.track:visible').count(), expected.length)
      if (dir && name === 'chromium' && [390, 1280].includes(width))
        await p.screenshot({ path: join(dir, 'evidence-' + width + '.png'), fullPage: true })
      if ([320, 1280].includes(width)) {
        const violations = await p.evaluate(async () =>
          (await globalThis.axe.run(document)).violations.map((v) => [v.id, v.nodes[0].target]),
        )
        assert.deepEqual(violations, [])
      }
    }
    const summary = p.locator('summary').first()
    await summary.focus()
    await p.keyboard.press('Enter')
    await p.locator('details[open] dl').first().waitFor()
    await p.keyboard.press('Space')
    assert.equal(await p.locator('details[open]').count(), 0)
    await p.locator('nav a[href="#limits"]').click()
    await p.waitForURL(url + '#limits')
    await p.reload()
    await p
      .locator('#limits .warning')
      .getByText(archive ? /2건 실패/ : /Firefox는 임시 앱/)
      .waitFor()
    await p.goBack()
    await p.waitForURL(url)
    await p.setViewportSize({ width: 320, height: 640 })
    for (const item of await p.locator('summary').all()) await item.click()
    assert.equal(await p.locator('details[open]').count(), expected.length / 2)
    await bounds()
    await p.setViewportSize({ width: 790, height: 1000 })
    await p.emulateMedia({ media: 'print' })
    await bounds()
    assert.ok((await p.locator('table').isVisible()) && (await p.locator('#limits .warning').isVisible()))
    if (dir && name === 'chromium') {
      await p.pdf({ path: join(dir, 'print-check.pdf'), preferCSSPageSize: true, printBackground: true })
      await p.locator('details').evaluateAll((nodes) => nodes.forEach((n) => (n.open = false)))
      await p.pdf({ path: join(dir, 'print-closed.pdf'), preferCSSPageSize: true, printBackground: true })
    }
    assert.deepEqual(issues, [])
    results.push({
      name,
      version: browser.version(),
      rows: expected.length,
      jsDisabled: true,
      sizes,
      axe: 2,
      externalRequests: 0,
    })
  } finally {
    await browser.close()
  }
}
console.log(JSON.stringify({ ok: true, results }))
