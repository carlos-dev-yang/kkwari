// Browser acceptance uses a real HTTP origin and an independent SQLite
// writer. The stored estimates must remain unchanged across a live lookup.
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { launch } from '../scripts/browser.mjs'
import { startCatalogue } from '../server/catalogue.mjs'
import { compilePlan } from '../publication/plan.mjs'
import { servePublic } from '../server/public.mjs'
import { replaceDocument } from './publication/vendor.mjs'
import expected from './publication/expect.json' with { type: 'json' }
const shots = process.env.KKWARI_SCREENSHOTS
if (shots) mkdirSync(shots, { recursive: true })
const plan = compilePlan()
const axe = readFileSync('node_modules/axe-core/axe.min.js', 'utf8')
const results = []
const widths = [320, 390, 768, 1280]

async function run(name) {
  const browser = await launch(name)
  const dir = mkdtempSync(join(tmpdir(), 'kkwari-public-e2e-'))
  const file = join(dir, 'prices.sqlite')
  let slow = false,
    down = false
  const service = await startCatalogue({
    scope: 'public',
    file,
    beforeRequest: async (_, res) => {
      if (slow) await new Promise((r) => setTimeout(r, 150))
      if (down) {
        res.writeHead(503)
        res.end()
      }
    },
  })
  const db = new DatabaseSync(file)
  const app = await servePublic(plan, {
    port: 0,
    endpoint: service.connection.url,
    key: service.connection.key,
  })
  const errors = [],
    failures = [],
    requests = []
  const summary = {
    name,
    version: browser.version(),
    widths,
    pages: [],
    accessibility: [],
    actions: [],
    errors,
  }
  const open = async (js = true, agent = 'Relay-Reader/1', width = 1280) => {
    const page = await browser.newPage({
      userAgent: agent,
      javaScriptEnabled: js,
      viewport: { width, height: 900 },
    })
    page.setDefaultTimeout(6000)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (['warning', 'error'].includes(m.type())) {
        if (down && /503|Failed to load resource/i.test(m.text())) return
        errors.push(m.text().slice(0, 180))
      }
    })
    page.on('request', (r) => requests.push(r.url()))
    page.on('response', (r) => {
      if (r.status() >= 400 && !(r.url() === app.url + '/current' && r.status() === 503))
        failures.push([r.status(), r.url()])
    })
    return page
  }
  const shot = async (page, key, fullPage = true) => {
    if (shots && name === 'chromium')
      await page.screenshot({ path: join(shots, 'public-' + key + '.png'), fullPage })
  }
  async function checkSize(page) {
    const problems = await page.evaluate(() => {
      const problems = []
      if (document.documentElement.scrollWidth > innerWidth + 1) problems.push('horizontal scroll')
      for (const el of document.querySelectorAll('img,a,button,input,h1,dd')) {
        if (el.classList.contains('skip')) continue
        const r = el.getBoundingClientRect()
        if (!r.width || !r.height || r.left < -1 || r.right > innerWidth + 1)
          problems.push(el.tagName + ' ' + el.textContent)
        if (el.tagName === 'IMG' && (!el.complete || !el.naturalWidth))
          problems.push('broken ' + el.currentSrc)
      }
      return problems
    })
    assert.deepEqual(problems, [])
  }
  async function audit(page, key) {
    await page.evaluate(axe)
    const stats = await page.evaluate(async () => {
      const { violations, passes, incomplete } = await window.axe.run(document)
      return {
        passedRules: passes.length,
        manualReview: incomplete.map((x) => x.id),
        violations: violations.map((v) => ({ rule: v.id, cause: v.nodes[0].failureSummary })),
      }
    })
    assert.deepEqual(stats.violations, [], key)
    summary.accessibility.push({ page: key, ...stats })
  }
  const twoTotals = ['19,060원', '28,060원']
  const amounts = (page) => page.locator('.record [data-field="totalKrw"] dd').allTextContents()
  try {
    assert.equal(service.calls.length, 3)
    const p = await open()
    for (const path of expected.pages) {
      const resp = await p.goto(app.url + path)
      assert.equal(resp.status(), 200)
      assert.equal(p.url(), app.url + path)
      assert.equal(await p.title(), expected.titles[path])
      assert.equal(await p.locator('h1').innerText(), expected.titles[path])
      assert.ok((await p.locator('main').innerText()).length > 40)
      assert.equal(
        await p.locator('nextjs-portal,vite-error-overlay,webpack-dev-server-client-overlay').count(),
        0,
      )
      const doc = await (await p.request.get(app.url + path + 'document.json')).json()
      assert.equal(await p.locator('meta[name=relay-revision]').getAttribute('content'), doc.revision)
      assert.equal(await p.locator('link[rel=canonical]').getAttribute('href'), p.url())
      assert.equal(await p.locator('meta[property="og:title"]').getAttribute('content'), doc.title)
      const ld = JSON.parse(await p.locator('script[type="application/ld+json"]').textContent())
      assert.equal(ld.name, doc.title)
      assert.equal(ld.url, p.url())
      assert.equal(await p.locator('form').count(), path.endsWith('/print/') ? 1 : 0)
      if (!(await p.evaluate(() => Boolean(navigator.modelContext)))) {
        assert.equal(await p.locator('[toolname], [tooldescription], [toolautosubmit]').count(), 0)
      }
      assert.equal(await p.locator('script[src]').count(), path.endsWith('/print/') ? 1 : 0)
      for (const width of widths) {
        await p.setViewportSize({ width, height: 900 })
        await p.evaluate(() => Promise.all([...document.images].map((img) => img.decode())))
        await checkSize(p)
        if (path === '/print/' && width === 390) await shot(p, 'mobile')
      }
      await audit(p, path)
      if (path === '/print/') await shot(p, 'desktop')
      summary.pages.push({
        path,
        revision: doc.revision,
        visible: await p.locator('[data-field]').count(),
      })
    }
    assert.equal(service.calls.length, 3, 'static visits must not issue any backend requests')
    assert.equal(
      requests.some((url) => /\.wasm|studio-ui|\/lab\/|\/prices/.test(url)),
      false,
    )
    await p.goto(app.url + '/')
    await p.locator('nav a[href="/print/"]').click()
    await p.waitForURL(app.url + '/print/')
    await p.locator('a[hreflang="en"]').click()
    await p.waitForURL(app.url + '/en/print/')
    assert.deepEqual(await amounts(p), ['19,060 KRW', '28,060 KRW'])
    await p.locator('a[hreflang="ko"]').click()
    await p.waitForURL(app.url + '/print/')
    assert.deepEqual(await amounts(p), twoTotals)
    db.prepare('update offers set unitKrw=? where vendorId=?').run(
      expected.changed.unitKrw,
      expected.changed.vendor,
    )
    const amount = p.locator('#current-result [data-field=totalKrw] dd')
    const copies = p.getByRole('spinbutton', { name: '인쇄 부수' })
    const submit = p.getByRole('button', { name: '견적 확인' })
    await copies.fill('101')
    await copies.press('Enter')
    await amount.waitFor()
    assert.equal(await amount.textContent(), '19,060원')
    const initial = service.calls.length
    await copies.fill('201')
    assert.equal(await amount.count(), 0)
    const response = p.waitForResponse((r) => r.url() === app.url + '/current')
    await submit.click()
    const result = await response
    assert.equal(result.status(), 200)
    assert.equal(result.headers()['x-robots-tag'], 'noindex')
    assert.match(result.headers()['cache-control'], /private, no-store/)
    await amount.waitFor()
    assert.equal(await amount.textContent(), '28,360원')
    assert.deepEqual(await amounts(p), twoTotals)
    assert.equal(p.url(), app.url + '/print/')
    assert.equal(service.calls.length, initial + 1)
    await checkSize(p)
    await shot(p, 'current')
    await audit(p, 'current')
    summary.actions.push('ko → en → ko', 'keyboard 101 = 19060', '201 = 28360, published 28060')
    await p.route(
      app.url + '/current',
      async (route) => {
        const reply = await route.fetch()
        const data = await reply.text()
        assert.ok(data.includes('"totalKrw":28360'))
        await route.fulfill({ response: reply, body: data.replace('"totalKrw":28360', '"totalKrw":1') })
      },
      { times: 1 },
    )
    await submit.click()
    await p.getByText('현재 견적을 확인할 수 없습니다.', { exact: false }).waitFor()
    assert.equal(await amount.count(), 0)
    summary.actions.push('reject changed bytes under an unchanged revision')
    // A different deployment can issue a fresh revision over the wrong model.
    const changed = '조회 형식이 변경되었습니다.'
    const invalid = '현재 견적을 확인할 수 없습니다.'
    for (const [message, mutate] of [
      [invalid, (d) => (d.rows[0].totalKrw = '28360')],
      [changed, (d) => (d.columns.at(-1).unit = 'sheet')],
      [changed, (d) => (d.columns.at(-1).label = '원가')],
      [
        changed,
        (d) => {
          d.rows[0].totalKrw = '28360'
          d.columns.at(-1).unit = 'text'
        },
      ],
      [changed, (d) => (d.demo = !d.demo)],
      [invalid, (d) => (d.rows[0].copies = 101)],
    ]) {
      await p.route(app.url + '/current', (route) => replaceDocument(route, mutate), { times: 1 })
      await copies.fill('201')
      await submit.click()
      await p.getByText(message, { exact: false }).waitFor()
      assert.equal(await amount.count(), 0)
      assert.deepEqual(await amounts(p), twoTotals)
    }
    await submit.click()
    await amount.waitFor()
    assert.equal(await amount.textContent(), '28,360원')
    summary.actions.push('reject six incorrectly typed or mismatched results with fresh revisions')
    slow = true
    const sent = p.waitForRequest((r) => r.url() === app.url + '/current')
    await submit.click()
    await sent
    await copies.fill('101')
    await p.waitForTimeout(240)
    assert.equal(await p.locator('#current-result').textContent(), '')
    slow = false
    summary.actions.push('discard obsolete reply')
    down = true
    await submit.click()
    await p.getByText('현재 견적을 확인할 수 없습니다.', { exact: false }).waitFor()
    assert.deepEqual(await amounts(p), twoTotals)
    await shot(p, 'unavailable')
    await p.close()
    down = false
    summary.actions.push('503, snapshot preserved')
    for (const [agent, path] of [
      ['Googlebot/2.1', '/print/'],
      ['OAI-SearchBot/1.0', '/workshops/poster/'],
      ['Yeti/1.1', '/'],
    ]) {
      const q = await open(false, agent, 390)
      const first = await q.goto(app.url + path)
      assert.ok((await first.text()).includes(expected.titles[path]))
      assert.equal(await q.locator('h1').innerText(), expected.titles[path])
      if (path === '/print/') assert.deepEqual(await amounts(q), twoTotals)
      await q.close()
    }
    const noJs = await open(false, 'Browser', 390)
    await noJs.goto(app.url + '/print/')
    assert.equal(await noJs.locator('[toolname], [tooldescription], [toolautosubmit]').count(), 0)
    const n = service.calls.length
    const nav = noJs.waitForNavigation()
    await noJs.locator('button[type=submit]').click()
    const rr = await nav
    assert.equal(rr.status(), 200)
    assert.equal(rr.request().method(), 'POST')
    assert.equal(rr.headers()['x-robots-tag'], 'noindex')
    assert.equal(await noJs.title(), '현재 인쇄 견적')
    assert.deepEqual(await amounts(noJs), ['28,360원'])
    assert.equal(service.calls.length, n + 1)
    await checkSize(noJs)
    await shot(noJs, 'no-js')
    await noJs.locator('nav a').click()
    down = true
    const denied = noJs.waitForNavigation()
    await noJs.locator('button[type=submit]').click()
    const outage = await denied
    assert.equal(outage.status(), 503)
    assert.equal(await noJs.title(), '지금은 조회할 수 없습니다')
    assert.equal(await noJs.locator('main a').getAttribute('href'), '/print/')
    await noJs.locator('main a').click()
    assert.deepEqual(await amounts(noJs), twoTotals)
    down = false
    await noJs.close()
    summary.actions.push('JS off 503 recovery to published prices')
    summary.actions.push('JS off document plus POST result', 'Googlebot, OAI-SearchBot, Yeti without JS')
    assert.equal(service.drafts(), 0)
    assert.equal(db.prepare('select count(*) n from saved').get().n, 0)
    assert.deepEqual(failures, [])
    assert.deepEqual(errors, [])
    results.push(summary)
  } finally {
    await browser.close()
    await app.close()
    db.close()
    await service.close()
    rmSync(dir, { force: true, recursive: true })
  }
}
for (const name of (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')) await run(name)
console.log(JSON.stringify({ ok: true, results }))
