// Exercise actual touch events, rotation and history navigation using a
// real account per tab. These are mobile emulation checks, not hardware tests.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from '../../scripts/browser.mjs'
import { startFolio } from '../../server/folio/site.mjs'
const portrait = { width: 375, height: 667 },
  landscape = { width: 844, height: 390 }
const by = (p, role, name) => p.getByRole(role, { name, exact: true })
const tap = (p, name) => by(p, 'button', name).tap()
const modal = (p, name) => by(p, 'dialog', name)
const metric = (p, value) => p.locator('[data-metric="revenueKrw"][data-value="' + value + '"]').waitFor()
const ready = (p) => p.locator('main[data-sequence][aria-busy=false]').waitFor()
const results = []
const shots = process.env.KKWARI_SCREENSHOTS
if (shots) mkdirSync(shots, { recursive: true })
for (const name of (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')) {
  const dir = mkdtempSync(join(tmpdir(), 'folio-mobile-')),
    file = join(dir, 'store.json')
  const writes = [],
    issues = []
  const browser = await launch(name)
  const ctx = await browser.newContext({
    viewport: portrait,
    deviceScaleFactor: 2,
    hasTouch: true,
    ...(name !== 'firefox' ? { isMobile: true } : {}),
  })
  const target = name === 'webkit' ? 'wasm' : 'native'
  const app = await startFolio({
    target,
    file,
    trace: (e) => {
      if (e.type === 'http' && e.method !== 'GET') writes.push(e.action)
    },
  })
  async function shot(p, id) {
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, id)
    if (shots && name === 'chromium')
      await (id === 'chart' ? p.locator('.chart') : p).screenshot({
        path: join(shots, 'touch-' + id + '.png'),
        scale: 'css',
      })
  }
  async function open(account, screen) {
    const page = await ctx.newPage()
    page.setDefaultTimeout(6500)
    page.on('pageerror', (e) => issues.push(e.message))
    page.on('console', (m) => {
      if (['error', 'warning'].includes(m.type())) issues.push(m.text().slice(0, 160))
    })
    await page.goto(app.urls[account] + '/' + screen)
    await ready(page)
    await page.evaluate(() => {
      window.observedPointers = []
      document.addEventListener(
        'pointerdown',
        (event) => {
          window.observedPointers.push([event.pointerType, !!event.target.closest('.graph')])
        },
        true,
      )
    })
    return page
  }
  try {
    const [shop, live, feed, other] = await Promise.all([
      open('seoyun', 'shop'),
      open('seoyeon', 'live'),
      open('seoyun', 'feed'),
      open('daon', 'feed'),
    ])
    await tap(live, '5분')
    await tap(shop, '블루 가든 담기')
    await by(shop, 'button', '장바구니 1 · 31,000원').waitFor()
    await tap(shop, '오후의 온도 담기')
    await tap(shop, '장바구니 2 · 52,000원')
    await tap(modal(shop, '담은 작품'), '주문하기')
    const review = modal(shop, '주문 확인')
    await review.waitFor()
    await shop.setViewportSize(landscape)
    const reviewed = review.locator('[data-total="52000"]')
    await reviewed.waitFor()
    await by(review, 'button', '주문 확정').scrollIntoViewIfNeeded()
    await reviewed.scrollIntoViewIfNeeded()
    assert.equal(await reviewed.innerText(), '52,000원')
    await shot(shop, 'review-wide')
    await tap(review, '주문 확정')
    await shop.setViewportSize(portrait)
    const orders = modal(shop, '내 주문')
    await orders.getByText('주문 접수', { exact: true }).waitFor()
    await metric(live, 52000)
    await shot(shop, 'received')
    await live.locator('[data-metric=revenueKrw]').tap()
    await tap(live, '일시정지')
    await by(live, 'button', '실시간 재개').waitFor()
    const graph = live.getByRole('slider')
    const sample = async (fraction) => {
      const box = await graph.boundingBox()
      await graph.tap({ position: { x: Math.round(box.width * fraction), y: Math.round(box.height * 0.5) } })
      await live.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
      )
      const current = Number(await graph.getAttribute('aria-valuenow'))
      assert.ok(current > 0 && current < 59, name + ' touch selected endpoint ' + current)
      assert.equal(await graph.locator('.tooltip').isVisible(), true)
      return current
    }
    const picked = [await sample(0.5), await sample(0.8)]
    await graph.scrollIntoViewIfNeeded()
    await shot(live, 'chart')
    await live.setViewportSize(landscape)
    await live.waitForFunction(() => {
      const graph = document.querySelector('.graph')
      return graph.clientWidth > 375 && Math.abs(graph.clientWidth - graph.viewBox.baseVal.width) <= 1
    })
    picked.push(await sample(0.5))
    assert.ok(picked[2] > 20 && picked[2] < 36)
    await live.setViewportSize(portrait)
    const touch = await live.evaluate(() =>
      window.observedPointers.filter(([_, chart]) => chart).map(([source]) => source),
    )
    assert.deepEqual(touch, ['touch', 'touch', 'touch'])
    assert.ok(picked[0] > 20 && picked[0] < 36 && picked[1] > picked[0] + 10)
    await tap(orders, '주문 취소')
    await tap(shop, '취소 확정')
    await orders.getByText('취소 완료', { exact: true }).waitFor()
    await metric(live, 52000)
    await tap(live, '실시간 재개')
    await metric(live, 0)
    const text = '터치로 고른 작품과 피드'
    await feed.getByRole('textbox', { name: '게시글 내용' }).fill(text)
    await tap(feed, '작품 첨부')
    await tap(modal(feed, '작품 첨부'), '블루 가든 28,000원')
    await tap(feed, '게시하기')
    const entry = other.locator('article').filter({ hasText: text })
    await entry.waitFor()
    await by(entry, 'link', '블루 가든 28,000원').tap()
    await modal(other, '블루 가든').waitFor()
    await other.goBack()
    await ready(other)
    await entry.waitFor()
    assert.equal(other.url(), app.urls.daon + '/feed')
    assert.equal(await by(entry, 'button', '글 삭제').count(), 0)
    await tap(entry, '좋아요 0')
    await by(feed.locator('article').filter({ hasText: text }), 'button', '좋아요 1').waitFor()
    await shot(other, 'back')
    const db = JSON.parse(readFileSync(file))
    assert.deepEqual(
      [db.Orders.length, db.Orders[0].Stage, db.Available.blue, db.Available.sun, db.Posts.length],
      [1, 'cancelled', 84, 72, 4],
    )
    assert.deepEqual(writes, [
      'market.adjust',
      'market.adjust',
      'market.order',
      'market.cancel',
      'social.publish',
      'social.like',
    ])
    assert.deepEqual(issues, [])
    results.push({
      name,
      version: browser.version(),
      target,
      portrait,
      landscape,
      picked,
      touch,
      writes,
      history: true,
      issues,
    })
  } catch (e) {
    console.error(name, writes, issues)
    if (shots)
      for (const [i, p] of ctx.pages().entries())
        await p
          .screenshot({ path: join(shots, 'touch-problem-' + name + '-' + i + '.png'), scale: 'css' })
          .catch(() => {})
    throw e
  } finally {
    await browser.close()
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
console.log(JSON.stringify({ ok: true, results }))
