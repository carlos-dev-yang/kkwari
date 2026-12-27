// Three independent tasks under one controller. Observe the real browser
// beside standalone storefront, feed and analytics sessions on the same Go.
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { launch } from '../../scripts/browser.mjs'
import { startFolio } from '../../server/folio/site.mjs'
import { frameAudit } from '../folio/frame-audit.mjs'
import { verifyCheckout } from './checkout.mjs'
import { demo, until } from './helper.mjs'

const shots = process.env.KKWARI_SCREENSHOTS
if (shots) mkdirSync(shots, { recursive: true })
const axe = readFileSync('node_modules/axe-core/axe.min.js', 'utf8')
const results = []
const button = (page, name) => page.getByRole('button', { name, exact: true })
const click = (page, name) => button(page, name).click()
const field = (p) => p.getByRole('textbox', { name: '게시글 내용' })
const has = (p, name) => p.getByText(name, { exact: true }).first().waitFor()
const amount = (p, n) =>
  p
    .locator('[data-total="' + n + '"]:visible')
    .first()
    .waitFor()
const metric = (p, k, n) => p.locator('[data-metric="' + k + '"][data-value="' + n + '"]').waitFor()
const viewport = { width: 1536, height: 1024 }
const post = '첫 장을 골랐어요. 파란 잎사귀가 참 선명하네요.'
const draft = '세션이 바뀌지 않는 동안의 초안'
for (const name of (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')) {
  const browser = await launch(name)
  const context = await browser.newContext({ locale: 'ko-KR', viewport })
  context.setDefaultTimeout(9000)
  let cleanup, app
  const data = await demo({ after: (fn) => (cleanup = fn) })
  const db = () => JSON.parse(readFileSync(data.file, 'utf8'))
  const audit = frameAudit()
  const trace = [],
    issues = [],
    checks = [],
    layouts = []
  const sources = new Map(),
    commands = []
  const gate = Promise.withResolvers()
  let held = false
  const mark = (label) => {
    checks.push(label)
    console.error(name, label)
  }
  const effects = (key) => trace.filter((e) => e.type === 'http' && e.action === key)
  async function open(actor, screen, transport = 'mixed') {
    const page = await context.newPage()
    const subs = []
    sources.set(page, subs)
    const record = (path, raw) => {
      const msg = JSON.parse(String(raw))
      assert.equal(msg.protocol, 'relay.stream/2')
      commands.push([actor, path, msg.action])
    }
    page.on('pageerror', (e) => issues.push([actor, e.message]))
    page.on('console', (m) => {
      if (['warning', 'error'].includes(m.type())) issues.push([actor, m.type(), m.text().slice(0, 200)])
    })
    page.on('response', (res) => {
      const path = new URL(res.url()).pathname
      if (res.status() >= 400) issues.push([actor, path, res.status()])
      if (path.endsWith('/stream')) {
        if (!res.headers()['content-type']?.startsWith('text/event-stream')) issues.push([path, 'MIME'])
        subs.push(path)
      }
    })
    page.on('request', (req) => {
      const url = new URL(req.url())
      if (url.origin !== app.urls[actor] || url.pathname.startsWith('/v1/'))
        issues.push([actor, url.origin, url.pathname])
      if (url.pathname.endsWith('/view/intent')) record(url.pathname, req.postData())
      if (url.pathname.endsWith('/view/send')) issues.push('unexpected legacy path')
    })
    page.on('websocket', (w) => {
      const path = new URL(w.url()).pathname
      subs.push(path)
      w.on('framesent', (packet) => record(path, packet.payload))
    })
    const url = app.urls[actor] + '/' + screen + (transport === 'mixed' ? '' : '?transport=' + transport)
    await page.goto(url, { waitUntil: 'domcontentloaded' })
    if (screen === 'room') {
      for (const key of ['shop', 'live', 'feed'])
        await page.locator('[data-part=' + key + '][data-sequence][aria-busy=false]').waitFor()
      assert.equal(await page.title(), '라이브 룸 · Folio')
      assert.equal(await page.locator('nav [aria-current]').textContent(), '라이브 룸')
      await page.evaluate(axe)
    } else {
      await page.locator('main[data-revision]:not([data-revision=""])[aria-busy=false]').waitFor()
      await audit.attach(page, screen, actor)
    }
    assert.equal(page.url(), url)
    assert.equal(await page.locator('main h1:visible').count(), 1)
    assert.equal(
      await page
        .locator(
          'vite-error-overlay, nextjs-portal, #webpack-dev-server-client-overlay, [role=alert]:visible',
        )
        .count(),
      0,
    )
    return page
  }
  async function layout(page, id, width, height, run) {
    await page.setViewportSize({ width, height })
    await page.mouse.move(1, 1)
    const out = await page.evaluate(async (run) => {
      await document.fonts.ready
      await Promise.all([...document.images].map((i) => i.decode()))
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      const violations = run
        ? (await window.axe.run(document)).violations.map((v) => [
            v.id,
            v.nodes[0].target,
            v.nodes[0].failureSummary,
          ])
        : []
      return {
        overflow: document.documentElement.scrollWidth - innerWidth,
        offscreen: [...document.querySelectorAll('body *')]
          .filter((n) => n.getBoundingClientRect().right > innerWidth + 1)
          .map((el) => [el.tagName, el.className, Math.round(el.getBoundingClientRect().right)])
          .slice(0, 25),
        violations,
        clipped: [
          ...document.querySelectorAll(
            'button, h1, h2, article p, .room-info,nav a,.room-stats,.room-stats b,.room-feed,.thumbnails',
          ),
        ]
          .filter((n) => n.clientWidth > 0 && n.scrollWidth > n.clientWidth + 2)
          .map((n) => n.outerHTML.slice(0, 100)),
      }
    }, run)
    if (shots && name !== 'webkit')
      await page.screenshot({ path: join(shots, name + '-room-' + id + '.png'), fullPage: true })
    layouts.push({ id, width, height, run, ...out })
    assert.ok(out.overflow <= 1, id + ' width ' + width + ' ' + out.overflow + JSON.stringify(out.offscreen))
    assert.deepEqual(out.clipped, [], id)
    assert.deepEqual(out.violations, [], id)
  }
  try {
    app = await startFolio({
      api: data.api,
      trace: (e) => trace.push(e),
      intercept: (packet) => {
        audit.response(packet)
        if (packet.actor === 'seoyun' && packet.action === 'market.adjust' && !held) {
          held = true
          return gate.promise
        }
      },
    })
    mark('Three apps, mixed / all WebSocket / all SSE and three standalone UI sessions')
    const [room, wsOnly, sseOnly, shop, feed, live] = await Promise.all([
      open('seoyun', 'room'),
      open('daon', 'room', 'ws'),
      open('seoyeon', 'room', 'sse'),
      open('seoyun', 'shop', 'sse'),
      open('daon', 'feed', 'ws'),
      open('seoyeon', 'live', 'ws'),
    ])
    const rooms = [room, wsOnly, sseOnly]
    const verifySubscriptions = () => {
      if (name !== 'chromium') return
      assert.deepEqual(sources.get(room).toSorted(), [
        '/feed/view/socket',
        '/live/view/stream',
        '/shop/view/socket',
      ])
      assert.deepEqual(sources.get(wsOnly).toSorted(), [
        '/feed/view/socket',
        '/live/view/socket',
        '/shop/view/socket',
      ])
      assert.deepEqual(sources.get(sseOnly).toSorted(), [
        '/feed/view/stream',
        '/live/view/stream',
        '/shop/view/stream',
      ])
      assert.equal([...sources.values()].flat().length, 12)
    }
    verifySubscriptions()
    await amount(room, 0)
    await field(feed).fill(draft)
    const entry = (p) => p.locator('article').filter({ hasText: post })
    mark('Hold one REST reply after commit. A different task must post before release')
    await click(room, '장바구니에 담기')
    await until(() => held, 'store command committed')
    assert.ok(await button(room, '장바구니에 담기').isDisabled())
    await field(room).fill(post)
    await click(room, '게시하기')
    await Promise.all([...rooms, feed].map((p) => entry(p).waitFor()))
    assert.equal(db().Posts.filter((p) => p.Body === post).length, 1)
    assert.equal(await field(feed).inputValue(), draft)
    assert.equal(await field(room).inputValue(), '')
    await amount(shop, 31000)
    await click(room, '일시정지')
    await button(room, '실시간 재개').waitFor()
    assert.ok(await button(room, '장바구니에 담기').isDisabled())
    const paused = await room.locator('[data-clock]').getAttribute('data-clock')
    gate.resolve()
    await amount(room, 31000)
    await click(room, '오후의 온도')
    await click(room, '장바구니에 담기')
    await amount(room, 52000)
    await amount(shop, 52000)
    for (const p of [wsOnly, sseOnly]) await amount(p, 0)
    assert.deepEqual(db().Carts.seoyun.Items, { blue: 1, sun: 1 })
    mark('One SSE order, three feeds, two free-running reports and a paused widget')
    await click(shop, '주문하기')
    await click(shop, '주문 확정')
    const history = shop.getByRole('dialog', { name: '내 주문' })
    await has(history, '주문 접수')
    await amount(room, 0)
    await click(room, '블루 가든')
    await has(room, '남은 수량 83장')
    await click(entry(wsOnly), '좋아요 0')
    await click(entry(sseOnly), '좋아요 1')
    await Promise.all([...rooms, feed].map((p) => button(entry(p), '좋아요 2').waitFor()))
    for (const p of [live, wsOnly, sseOnly]) {
      await metric(p, 'orderCount', 1)
      await metric(p, 'revenueKrw', 52000)
      await metric(p, 'actionCount', 3)
    }
    assert.equal(await room.locator('[data-clock]').getAttribute('data-clock'), paused)
    await metric(room, 'orderCount', 0)
    assert.equal(effects('market.order').length, 1)
    assert.equal(db().Orders.length, 1)
    assert.equal(db().Orders[0].Amount, 52000)
    assert.equal(db().Available.sun, 71)
    await click(room, '실시간 재개')
    await metric(room, 'revenueKrw', 52000)
    await metric(room, 'actionCount', 3)
    await click(room, '장바구니에 담기')
    await amount(room, 31000)
    await click(history, '닫기')
    await amount(shop, 31000)
    await click(shop, '컨트롤러 기록')
    await click(shop, 'Vue 표')
    const table = shop.locator('.facts-view table[data-revision]')
    await has(table, '31,000원')
    assert.equal(
      await table.getAttribute('data-revision'),
      await shop.locator('main').getAttribute('data-revision'),
    )
    mark('Responsive layout from 320 to 1536 pixels, axe and mixed subscriptions')
    for (const [id, w, h, run] of [
      ['desktop', 1536, 1024, true],
      ['laptop', 1280, 720, false],
      ['compact', 1024, 768, false],
      ['tablet', 768, 1024, false],
      ['mobile', 390, 844, true],
      ['small', 320, 640, false],
    ])
      await layout(room, id, w, h, run)
    await room.setViewportSize(viewport)
    mark('Only the owning cart changes. Vue sees the live React revision. Cancel once')
    await click(sseOnly, '여름의 해안')
    await click(sseOnly, '장바구니에 담기')
    await amount(sseOnly, 35000)
    await amount(wsOnly, 0)
    await amount(room, 31000)
    await click(room, '레몬 나무')
    await click(room, '장바구니에 담기')
    await has(table, '56,000원')
    assert.equal(
      await table.getAttribute('data-revision'),
      await shop.locator('main').getAttribute('data-revision'),
    )
    await click(shop, '닫기')
    await click(shop, '내 주문')
    await click(shop, '주문 취소')
    await click(shop, '취소 확정')
    await has(history, '취소 완료')
    for (const page of [...rooms, live]) await metric(page, 'revenueKrw', 0)
    assert.equal(db().Orders[0].Stage, 'cancelled')
    assert.equal(db().Available.blue, 84)
    assert.equal(effects('market.cancel').length, 1)
    assert.equal(effects('social.publish').length, 1)
    assert.equal(effects('social.like').length, 2)
    assert.equal(await field(feed).inputValue(), draft)
    verifySubscriptions()
    if (name === 'chromium') {
      assert.equal(commands.filter(([, , cmd]) => cmd === 'market.order').length, 1)
      assert.ok(commands.some(([, path, cmd]) => path === '/shop/view/intent' && cmd === 'market.order'))
      assert.ok(commands.some(([, path, cmd]) => path === '/feed/view/socket' && cmd === 'social.publish'))
      assert.ok(commands.some(([, path, cmd]) => path === '/feed/view/intent' && cmd === 'social.like'))
      assert.ok(commands.some(([, path, cmd]) => path === '/live/view/intent' && cmd === 'pulse.resume'))
    }
    const rendered = await audit.finish()
    mark('External change vs voluntary checkout close on WebSocket and SSE')
    const checkout = await verifyCheckout(browser, name === 'webkit' ? 'wasm' : 'native')
    assert.deepEqual(issues, [])
    results.push({
      checkout,
      name,
      version: browser.version(),
      screens: 6,
      tasks: 12,
      layouts,
      rendered,
      checks,
      issues,
      orders: db().Orders.length,
      posts: db().Posts.filter((p) => p.Body === post).length,
    })
  } catch (e) {
    console.error('Problems', issues)
    for (const p of context.pages()) {
      const alerts = await p
        .locator('[role=alert],dialog[open]')
        .allTextContents()
        .catch(() => [])
      if (alerts.length) console.error(p.url(), alerts.join(' ').slice(0, 140))
    }
    throw e
  } finally {
    gate.resolve()
    await browser.close()
    await app?.close()
    await cleanup()
  }
}
console.log(JSON.stringify({ ok: true, results }))
