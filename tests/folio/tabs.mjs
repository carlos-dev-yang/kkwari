// A single browser profile with multiple tabs on the *same* origin.
// Independent contexts can conceal browser connection starvation.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { startFolio } from '../../server/folio/site.mjs'
import { launch } from '../../scripts/browser.mjs'
import { buildGo } from '../../server/folio/go.mjs'
import { stream } from './wire.mjs'
import { frameAudit } from './frame-audit.mjs'
const bin = buildGo()
const results = []
for (const name of (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')) {
  const dir = mkdtempSync(join(tmpdir(), 'folio-many-tabs-'))
  const file = join(dir, 'workflow.json')
  const audit = frameAudit()
  const trace = []
  const drop = new Set()
  const app = await startFolio({
    file,
    bin,
    trace: (e) => trace.push(e),
    intercept: (packet) => {
      if (drop.delete(packet.action)) throw Error('lost after commit')
      audit.response(packet)
    },
  })
  let browser
  const errors = []
  try {
    browser = await launch(name)
    const context = await browser.newContext({ viewport: { width: 1360, height: 900 } })
    context.setDefaultTimeout(6000)
    const opened = []
    const start = performance.now()
    for (const screen of ['shop', 'live', 'feed', 'shop', 'live', 'feed', 'shop', 'feed']) {
      const p = await context.newPage()
      p.on('pageerror', (e) => errors.push(e.message))
      p.on('console', (m) => {
        if (['error', 'warning'].includes(m.type())) errors.push(m.text())
      })
      await p.goto(app.urls.seoyun + '/' + screen, { waitUntil: 'domcontentloaded' })
      await p.locator('main[data-sequence]').waitFor()
      await audit.attach(p, screen)
      opened.push({ screen, p })
      console.error(name, 'opened', opened.length, screen)
    }
    const openedMs = Math.round(performance.now() - start)
    const pages = (key) => opened.filter((v) => v.screen === key).map((v) => v.p)
    const shops = pages('shop'),
      feeds = pages('feed'),
      live = pages('live')
    const click = (p, label) => p.getByRole('button', { name: label, exact: true }).click()
    const see = (all, q) => Promise.all(all.map((p) => p.locator(q).first().waitFor()))
    const body = '여러 탭의 주문을 확인했어요.'
    await click(shops[0], '블루 가든 담기')
    await see(shops, '[data-total="31000"]')
    await click(shops[1], '오후의 온도 담기')
    await see(shops, '[data-total="52000"]')
    await click(shops[2], '주문하기')
    await click(shops[2], '주문 확정')
    await see(shops, '[data-total="0"]')
    await see(live, '[data-metric=revenueKrw][data-value="52000"]')
    await feeds[0].getByRole('textbox', { name: '게시글 내용' }).fill(body)
    await click(feeds[0], '게시하기')
    await see(feeds, 'article[data-post=p000005]')
    await click(feeds[1].locator('article[data-post=p000005]'), '좋아요 0')
    await see(feeds, 'article[data-post=p000005] .reaction[aria-pressed=true]')
    await see(live, '[data-metric=actionCount][data-value="2"]')
    assert.equal(trace.filter((e) => e.type === 'http' && e.method !== 'GET').length, 5)
    const d = JSON.parse(readFileSync(file))
    assert.equal(d.Orders.length, 1)
    assert.equal(d.Orders[0].Amount, 52000)
    assert.equal(d.Posts.at(-1).Body, body)
    assert.deepEqual(d.Posts.at(-1).Hearts, { seoyun: true })
    const rendered = await audit.finish()
    assert.equal(rendered.length, opened.length)
    // Simulate a short-lived session on the same real service. The old view
    // is revoked, and a new session can still read the committed order.
    const expiring = await startFolio({ api: app.api, ttl: 1400 })
    const exp = await context.newPage()
    exp.on('pageerror', (e) => errors.push(e.message))
    exp.on('console', (m) => {
      if (['warning', 'error'].includes(m.type())) errors.push(m.text())
    })
    try {
      await exp.goto(expiring.urls.seoyun + '/shop')
      await exp.locator('main[data-sequence]').waitFor()
      const before = await exp.locator('main').getAttribute('data-revision')
      await click(exp, '내 주문')
      await exp.locator('dialog [data-order]').waitFor()
      await exp.getByText('연결 시간이 만료되었습니다. 페이지를 다시 열어 주세요.').waitFor()
      assert.equal(await exp.locator('[data-order], .desktop-cart').count(), 0)
      await click(exp, '다시 연결')
      await exp.locator('main[data-sequence]').waitFor()
      assert.notEqual(await exp.locator('main').getAttribute('data-revision'), before)
      await click(exp, '내 주문')
      await exp.locator('dialog [data-order]').getByText('52,000원', { exact: true }).waitFor()
      assert.equal(JSON.parse(readFileSync(file)).Orders.length, 1)
    } finally {
      await exp.close()
      await expiring.close()
    }
    // Keep one shop open. Lose the order receipt and first status reply,
    // then move the purchase out of the recent window in a separate client.
    const isolated = shops[0]
    await Promise.all(opened.map(({ p }) => p !== isolated && p.close()))
    await audit.attach(isolated, 'shop')
    await click(isolated, '레몬 나무 담기')
    await click(isolated, '주문하기')
    drop.add('market.order')
    drop.add('market.status')
    await click(isolated, '주문 확정')
    await isolated.getByRole('button', { name: '다시 확인' }).waitFor()
    const purchase = JSON.parse(readFileSync(file)).Orders[1].Number
    const buyer = await stream(app.urls.seoyun)
    try {
      for (let i = 0; i < 31; i++) {
        await buyer.send('market.adjust', { sku: 'sun', direction: 'add' })
        await buyer.send('market.review')
        const placed = await buyer.send('market.order')
        assert.equal(placed.rows[0].orders[0].amountKrw, 27000)
      }
    } finally {
      buyer.close()
    }
    await click(isolated, '다시 확인')
    await isolated.getByRole('dialog', { name: '내 주문' }).waitFor()
    const previous = await isolated.locator('dialog').textContent()
    assert.ok(previous.includes(purchase), 'recovered number missing: ' + purchase)
    assert.equal(await isolated.locator('[data-order]').count(), 30)
    assert.equal(await isolated.locator('[data-order="' + purchase + '"]').count(), 0)
    assert.equal(JSON.parse(readFileSync(file)).Orders.length, 33)
    const [oldReceipt] = await audit.finish()
    assert.equal(oldReceipt.last, JSON.parse(readFileSync(file)).Market)
    assert.ok(oldReceipt.last > oldReceipt.first + 31)
    assert.deepEqual(errors, [])
    results.push({
      oldReceipt: { newer: 31, historyLength: 30, confirmed: true, rendered: oldReceipt },
      expiryThenReconnect: true,
      name,
      tabs: opened.length,
      openedMs,
      writes: 5,
      orders: 1,
      amountKrw: 52000,
      interactions: 2,
      rendered,
      errors,
    })
  } finally {
    await browser?.close()
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
console.log(JSON.stringify({ ok: true, results }))
