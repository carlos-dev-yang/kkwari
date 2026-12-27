// Test what visitors actually see. Backend files and the frame trace are
// independent witnesses. No interception of API responses or fake timers.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch } from '../../scripts/browser.mjs'
import { root } from '../../node/paths.mjs'
import { demo, until } from './helper.mjs'
import { switchScreens, resumeRevoked } from './switch.mjs'

const pkg = JSON.parse(execFileSync(root + 'kkwari', ['pack', 'gallery'], { encoding: 'utf8' }))
assert.equal(pkg.runs, 54)
const shots = process.env.KKWARI_SCREENSHOTS
if (shots) mkdirSync(shots, { recursive: true })
const axe = readFileSync('node_modules/axe-core/axe.min.js', 'utf8')
const desktop = { width: 1536, height: 1024 }
const titles = { vote: '관객 투표', host: '투표 진행실', wall: '전광판' }
const button = (page, name) => page.getByRole('button', { name, exact: true })
const vote = (p, sku) => p.locator('article[data-sku="' + sku + '"] button')
const ready = (p) =>
  p.locator('main[data-sequence]:not([data-sequence=""])[aria-busy="false"] article').first().waitFor()
const tick = (p) =>
  p.evaluate(() =>
    document.fonts.ready.then(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
    ),
  )
const visible = (p, s) => p.getByText(s, { exact: true }).first().waitFor()
const reports = []
for (const name of (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')) {
  const browser = await launch(name)
  const context = await browser.newContext({ locale: 'ko-KR', viewport: desktop })
  context.setDefaultTimeout(10000)
  let cleanup
  let submitted = false,
    gate
  function hold() {
    const lock = Promise.withResolvers()
    gate = {
      submitted: false,
      promise: lock.promise,
      release: () => {
        gate = null
        lock.resolve()
      },
    }
    return gate
  }
  const release = Promise.withResolvers()
  const issues = [],
    packets = [],
    requests = [],
    audits = [],
    checks = []
  const app = await demo(
    { after: (fn) => (cleanup = fn) },
    {
      headless: false,
      pkg,
      beforeResult: (actor) => {
        if (actor === 'seoyun') {
          if (gate) {
            gate.submitted = true
            return gate.promise
          }
          submitted = true
          return release.promise
        }
      },
    },
  )
  const progress = (s) => {
    checks.push(s)
    console.error(name, s)
  }
  async function open(actor, query = '') {
    const screen = actor === 'wall' ? 'wall' : actor === 'curator' ? 'host' : 'vote'
    const url = app.urls[actor] + '/' + screen + query
    const p = await context.newPage()
    p.on('pageerror', (e) => issues.push([actor, 'error', e.message]))
    p.on('console', (m) => {
      if (['warning', 'error'].includes(m.type())) issues.push([actor, m.type(), m.text().slice(0, 240)])
    })
    p.on('response', (r) => {
      const path = new URL(r.url()).pathname
      if (r.status() >= 400) issues.push([actor, r.status(), path])
      requests.push({ actor, path, type: r.headers()['content-type'], status: r.status() })
    })
    p.on('websocket', (wire) => {
      const path = new URL(wire.url()).pathname
      for (const event of ['framesent', 'framereceived'])
        wire.on(event, (m) => {
          if (!path.endsWith('/view/socket')) return
          try {
            packets.push({ actor, path, event, ...JSON.parse(String(m.payload)) })
          } catch {
            issues.push([actor, 'malformed', path])
          }
        })
    })
    await p.goto(url, { waitUntil: 'domcontentloaded' })
    await ready(p)
    assert.equal(p.url(), url)
    assert.equal(await p.title(), titles[screen] + ' · Folio')
    const isWorker = query.includes('engine=worker')
    assert.equal(await p.locator('body').getAttribute('data-runtime'), isWorker ? 'worker' : 'native')
    assert.equal(await p.locator('main h1:visible').count(), 1)
    assert.equal(await p.locator('main article:visible').count(), 3)
    assert.equal(
      await p
        .locator('.alert:visible, vite-error-overlay, nextjs-portal, #webpack-dev-server-client-overlay')
        .count(),
      0,
    )
    await p.evaluate(axe)
    return p
  }
  async function audit(
    p,
    id,
    { run = true, width = desktop.width, height = desktop.height, dialog = false } = {},
  ) {
    await p.setViewportSize({ width, height })
    await tick(p)
    const stats = await p.evaluate(async (run) => {
      const { violations = [] } = run ? await window.axe.run(document) : {}
      return {
        overflow: document.documentElement.scrollWidth - innerWidth,
        hidden: [
          ...document.querySelectorAll(
            'main h1,main h2,button,nav a,progress,select,footer .summary,dialog strong',
          ),
        ]
          .filter((n) => n.getClientRects().length && n.clientWidth && n.scrollWidth > n.clientWidth + 2)
          .map((n) => n.outerHTML.slice(0, 90)),
        violations: violations.map((v) => [
          v.id,
          v.nodes.slice(0, 3).map((n) => [n.target, n.failureSummary]),
        ]),
        open: !!document.querySelector('dialog[open]'),
        buttons: [...document.querySelectorAll('main button.select')].map((n) =>
          Math.ceil(n.getBoundingClientRect().bottom),
        ),
      }
    }, run)
    // This Playwright WebKit build injects a <style>body {}</style> at capture.
    // Keep CSP and console assertions intact. Audit its live layout without that injection.
    if (shots && name !== 'webkit')
      await p.screenshot({
        path: join(shots, name + '-' + id + '.png'),
        fullPage: !dialog,
        caret: 'initial',
      })
    audits.push({ id, width, height, axe: run, ...stats })
    assert.equal(stats.open, dialog, id)
    assert.ok(stats.overflow <= 1, id + ' horizontal overflow ' + stats.overflow)
    assert.deepEqual(stats.hidden, [], id + ' clips text')
    if (width >= 1280)
      assert.ok(
        stats.buttons.every((b) => b <= height),
        id + ' actions below fold ' + stats.buttons.join(','),
      )
    assert.deepEqual(stats.violations, [], id + ' axe')
  }
  async function state(pages, counts, percents) {
    const n = counts.reduce((a, b) => a + b, 0)
    await Promise.all(
      pages.map(async (p) => {
        await p.waitForFunction(
          ({ counts, n }) =>
            document.querySelector('#voters')?.textContent === '총 ' + n + '명 참여' &&
            counts.every(
              (v, i) => document.querySelectorAll('article .line span')[i]?.textContent === v + '표',
            ),
          { counts, n },
        )
        assert.deepEqual(
          await p.locator('article progress').evaluateAll((bars) => bars.map((b) => b.value)),
          percents,
          p.url(),
        )
      }),
    )
  }
  try {
    progress('React, Vue, DOM, two browser Workers')
    const [a, b, c, host, wall, wSse, wWs] = await Promise.all([
      open('seoyun'),
      open('daon', '?transport=sse'),
      open('seoyeon'),
      open('curator'),
      open('wall', '?transport=ws'),
      open('wall', '?engine=worker&transport=sse'),
      open('wall', '?engine=worker&transport=ws'),
    ])
    const pages = [a, b, c, host, wall, wSse, wWs]
    await state(pages, [0, 0, 0], [0, 0, 0])
    assert.equal(app.count('wall'), 1)
    if (name === 'chromium')
      for (const page of [wSse, wWs])
        assert.ok(page.workers().some((w) => w.url().endsWith('/assets/gallery-worker.js')))
    assert.equal(await wall.locator('main button').count(), 0)
    assert.equal(await host.locator('button.select').count(), 0)
    assert.equal(await a.locator('nav a[aria-current=page]').textContent(), '관객 투표')
    await a.locator('.person').click()
    assert.equal(await a.locator('#guests a:visible').count(), 2)
    assert.equal(await a.getByRole('link', { name: '이다온' }).getAttribute('href'), app.urls.daon + '/vote')
    await a.keyboard.press('Escape')
    assert.equal(await a.locator('#guests:visible').count(), 0)
    progress('Hold the two-vote receipt while seven views reach three')
    await vote(b, 'coast').click()
    await state(pages, [0, 1, 0], [0, 100, 0])
    await vote(a, 'blue').click()
    await until(() => submitted, 'own receipt waiting')
    await state(pages, [1, 1, 0], [50, 50, 0])
    await vote(c, 'blue').click()
    await state(pages, [2, 1, 0], [67, 33, 0])
    assert.equal(await vote(a, 'coast').isDisabled(), true, 'do not expose a second write while waiting')
    assert.equal(await vote(b, 'blue').isEnabled(), true)
    release.resolve()
    await a.locator('#inspect').click()
    await a.locator('dialog tbody').getByText('완료 #1', { exact: true }).waitFor()
    if (name === 'chromium') {
      const result = packets.find((p) => p.actor === 'seoyun' && p.kind === 'result')
      assert.equal(Object.hasOwn(result, 'view'), false)
      const original = packets.find((p) => p.actor === 'seoyun' && p.kind === 'view' && p.seq === result.at)
      assert.equal(original.settles, result.call)
      assert.equal(original.view.rows[0].total, 2)
      assert.ok(result.at < result.seq - 1)
      assert.equal(
        packets.filter((p) => p.actor === 'seoyun' && p.event === 'framesent' && p.action === 'gallery.cast')
          .length,
        1,
      )
    }
    assert.equal(app.db().Receipts.length, 3)
    assert.deepEqual(app.db().Votes, { seoyun: 'blue', daon: 'coast', seoyeon: 'blue' })
    assert.equal(await a.locator('#sample-value').textContent(), '3명 · 순번 4')
    await a.locator('#detach').click()
    await vote(b, 'sun').click()
    await state(pages, [2, 0, 1], [67, 0, 33])
    assert.equal(await a.locator('#sample-value').textContent(), '3명 · 순번 4')
    await a.locator('#detach').click()
    assert.equal(await a.locator('#sample-value').textContent(), '3명 · 순번 5')
    assert.equal(app.count('seoyun'), 1)
    await audit(a, 'inspector', { dialog: true })
    await audit(a, 'inspector-small', { width: 320, height: 640, dialog: true, run: false })
    await a.locator('#dismiss').click()
    await a.setViewportSize(desktop)
    assert.equal(await vote(a, 'blue').getAttribute('aria-pressed'), 'true')
    assert.equal(await vote(b, 'sun').getAttribute('aria-pressed'), 'true')
    await vote(b, 'coast').click()
    await state(pages, [2, 1, 0], [67, 33, 0])
    progress('Live timer, responsive and accessibility checks')
    await vote(a, 'sun').focus()
    await host.getByLabel('투표 시간').selectOption('180')
    await button(host, '타이머 시작').click()
    await Promise.all(
      pages.map((p) => p.waitForFunction(() => +document.querySelector('main').dataset.remaining > 0)),
    )
    const time = Number(await a.locator('main').getAttribute('data-remaining'))
    await a.waitForFunction((t) => Number(document.querySelector('main').dataset.remaining) < t, time)
    assert.equal(await vote(a, 'sun').evaluate((el) => document.activeElement === el), true)
    await a.locator('main').focus()
    for (const [page, key] of [
      [a, 'vote'],
      [host, 'host'],
      [wSse, 'wall'],
    ]) {
      await audit(page, key)
      await audit(page, key + '-laptop', { width: 1280, height: 720, run: false })
      await audit(page, key + '-mobile', { width: 390, height: 844 })
      await audit(page, key + '-small', { width: 320, height: 640, run: false })
      await page.setViewportSize(desktop)
    }
    progress('Host cut, reconnect, transport switch')
    const old = app.events.filter((e) => e.type === 'source' && e.opened && e.actor === 'daon').length
    app.disconnect('daon')
    await b.locator('#inspect').click()
    await b.locator('dialog tbody').getByText('재연결', { exact: true }).waitFor()
    await b.locator('#dismiss').click()
    await ready(b)
    assert.ok(app.events.filter((e) => e.type === 'source' && e.opened && e.actor === 'daon').length > old)
    assert.equal(await vote(b, 'coast').getAttribute('aria-pressed'), 'true')
    await Promise.all([c.waitForURL('**/vote?transport=sse'), c.getByLabel('전송 방식').selectOption('sse')])
    await ready(c)
    assert.equal(await vote(c, 'blue').getAttribute('aria-pressed'), 'true')
    await state(pages, [2, 1, 0], [67, 33, 0])
    await button(host, '지금 마감').click()
    await Promise.all([a, b, c, wall, wSse, wWs].map((p) => visible(p, '투표 결과')))
    await button(host, '다음 회차 열기').waitFor()
    await state(pages, [2, 1, 0], [67, 33, 0])
    assert.equal(await a.locator('button.select').count(), 0)
    assert.equal(await wall.locator('.hero strong').textContent(), '블루 가든')
    assert.equal(app.db().Open, false)
    await audit(wWs, 'result')
    await audit(a, 'closed', { width: 390, height: 844 })
    progress('Real five-second deadline, tie and zero votes')
    await button(host, '다음 회차 열기').click()
    await state(pages, [0, 0, 0], [0, 0, 0])
    await Promise.all([vote(b, 'sun').click(), vote(c, 'blue').click()])
    await state(pages, [1, 0, 1], [50, 0, 50])
    await host.getByLabel('투표 시간').selectOption('5')
    await button(host, '타이머 시작').click()
    await visible(host, '투표 마감')
    await Promise.all([wall, wSse, wWs].map((p) => p.getByText(/공동 1위/).waitFor()))
    assert.equal(app.db().Open, false)
    assert.equal(await a.getByText('공동 1위', { exact: true }).count(), 2)
    await button(host, '다음 회차 열기').click()
    await state(pages, [0, 0, 0], [0, 0, 0])
    await button(host, '지금 마감').click()
    await Promise.all([a, wall, wSse, wWs].map((p) => visible(p, '참여한 관객 없이 투표를 마쳤습니다.')))
    assert.equal(app.db().Receipts.length, 13)
    assert.equal(app.db().Round, 3)
    progress('Two voter Workers with independent Wasm, real duplex WS and SSE plus HTTP effects')
    await button(host, '다음 회차 열기').click()
    await state(pages, [0, 0, 0], [0, 0, 0])
    const [aWorker, bWorker] = await Promise.all([
      open('seoyun', '?engine=worker&transport=ws'),
      open('daon', '?engine=worker&transport=sse'),
    ])
    assert.equal(app.count('seoyun'), 1)
    assert.equal(app.count('daon'), 1)
    assert.equal(app.countPorts('seoyun'), 1)
    assert.equal(app.countPorts('daon'), 1)
    pages.push(aWorker, bWorker)
    await vote(aWorker, 'blue').click()
    await state(pages, [1, 0, 0], [100, 0, 0])
    await vote(bWorker, 'sun').click()
    await state(pages, [1, 0, 1], [50, 0, 50])
    for (const [page, selected] of [
      [a, 'blue'],
      [aWorker, 'blue'],
      [b, 'sun'],
      [bWorker, 'sun'],
    ]) {
      await page.locator('article[data-sku=' + selected + '] button[aria-pressed=true]').waitFor()
      assert.equal(await page.locator('button[aria-pressed=true]').count(), 1)
    }
    await vote(bWorker, 'blue').click()
    await state(pages, [2, 0, 0], [100, 0, 0])
    assert.deepEqual(app.db().Votes, { seoyun: 'blue', daon: 'blue' })
    await aWorker.locator('#inspect').click()
    await aWorker.locator('dialog tbody').getByText('완료 #1', { exact: true }).waitFor()
    assert.match(await aWorker.locator('.route').innerText(), /관객 중계.*WebSocket.*Worker.*React/)
    await audit(aWorker, 'voter-worker', { dialog: true })
    await aWorker.locator('#dismiss').click()
    app.disconnect('daon')
    await bWorker.locator('#inspect').click()
    await bWorker.locator('dialog tbody').getByText('재연결', { exact: true }).first().waitFor()
    await bWorker.locator('#dismiss').click()
    await ready(bWorker)
    await ready(b)
    await state(pages, [2, 0, 0], [100, 0, 0])
    await vote(bWorker, 'coast').click()
    await state(pages, [1, 1, 0], [50, 50, 0])
    await button(host, '지금 마감').click()
    await Promise.all([aWorker, bWorker].map((p) => visible(p, '투표 결과')))
    assert.equal(await aWorker.locator('button.select').count(), 0)
    assert.equal(app.db().Receipts.length, 19)
    progress(
      'Four simultaneous zero-listener replicas. React, Vue and DOM change during an outstanding command',
    )
    const switching = await switchScreens({
      app,
      pages,
      a,
      b,
      c,
      aWorker,
      bWorker,
      host,
      wall,
      audit,
      desktop,
      button,
      state,
      visible,
      hold,
    })
    progress('Permission revocation and cleanup')
    app.revoke('seoyun')
    await resumeRevoked(aWorker)
    await visible(a, '이 화면의 접근 권한이 변경되었습니다.')
    await visible(aWorker, '이 화면의 접근 권한이 변경되었습니다.')
    assert.equal(await aWorker.locator('article').count(), 0)
    assert.equal(app.countPorts('seoyun'), 0)
    assert.equal(await a.locator('article').count(), 0)
    assert.equal(await a.locator('#voters').textContent(), '집계 대기')
    await until(() => app.count('seoyun') === 0, 'revoked view released')
    assert.ok(requests.some((r) => r.actor === 'daon' && r.path === '/vote/view/intent' && r.status === 202))
    assert.ok(
      requests.some(
        (r) =>
          r.actor === 'curator' && r.path === '/host/view/stream' && r.type?.startsWith('text/event-stream'),
      ),
    )
    assert.ok(!requests.some((r) => r.actor === 'seoyun' && r.path === '/vote/view/intent'))
    assert.ok(!requests.some((r) => r.path.includes('/v1/')))
    assert.deepEqual(issues, [])
    reports.push({
      name,
      browser: browser.version(),
      checks,
      screens: pages.length,
      switching,
      receipts: app.db().Receipts.length,
      audits,
      issues,
    })
  } catch (error) {
    console.error(issues)
    throw error
  } finally {
    gate?.release()
    release.resolve()
    await browser.close()
    await cleanup()
  }
}
console.log(JSON.stringify({ ok: true, reports }))
