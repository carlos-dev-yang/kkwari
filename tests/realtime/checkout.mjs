// Two independent screens for the same customer, alternating WS and SSE.
// The guest orders in a private Go store. A previous test's receipts cannot satisfy this one.
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startFolio } from '../../server/folio/site.mjs'
import { buildGo } from '../../server/folio/go.mjs'
import { observeReview } from '../folio/review-audit.mjs'

const click = (page, name) => page.getByRole('button', { name, exact: true }).click()
const changed = '장바구니가 갱신되어 주문 확인을 닫았습니다. 변경된 내용을 확인해 주세요.'
const total = (page, n) => page.locator('aside dd[data-total="' + n + '"]').waitFor()
const review = (page) => page.getByRole('dialog', { name: '주문 확인' })
let bin
export async function verifyCheckout(browser, target) {
  const dir = mkdtempSync(join(tmpdir(), 'kkwari-review-'))
  const file = join(dir, 'db.json'),
    trace = [],
    issues = []
  const context = await browser.newContext({ locale: 'ko-KR', viewport: { width: 1500, height: 950 } })
  context.setDefaultTimeout(8000)
  let app
  const results = []
  try {
    app = await startFolio({ file, bin: (bin ??= buildGo()), target, trace: (e) => trace.push(e) })
    for (const [actor, transport, peer] of [
      ['seoyun', 'ws', 'sse'],
      ['daon', 'sse', 'ws'],
    ]) {
      const open = async (via) => {
        const page = await context.newPage()
        page.on('pageerror', (e) => issues.push(e.message))
        page.on('console', (m) => {
          if (['error', 'warning'].includes(m.type())) issues.push(m.text().slice(0, 200))
        })
        page.on('response', (r) => {
          if (r.status() >= 400) issues.push(r.status())
        })
        await page.goto(app.urls[actor] + '/shop?transport=' + via, { waitUntil: 'domcontentloaded' })
        await total(page, 0)
        return page
      }
      const [shop, sibling] = await Promise.all([open(transport), open(peer)])
      await click(shop, '블루 가든 담기')
      await total(sibling, 31000)
      await click(shop, '주문하기')
      await review(shop).waitFor()
      const interrupted = await observeReview(shop)
      await click(sibling, '오후의 온도 담기')
      await total(shop, 52000)
      await review(shop).waitFor({ state: 'detached' })
      await shop.getByText(changed, { exact: true }).waitFor()
      const alerts = await interrupted()
      assert.deepEqual(alerts, [changed])
      await click(shop, '안내 닫기')
      const unrequested = await observeReview(shop)
      for (const close of ['수량 수정', 'Escape', '닫기']) {
        await click(shop, '주문하기')
        await review(shop).waitFor()
        if (close === 'Escape') await shop.keyboard.press('Escape')
        else await click(review(shop), close)
        await review(shop).waitFor({ state: 'detached' })
      }
      const orders = () =>
        trace.filter((e) => e.type === 'http' && e.actor === actor && e.action === 'market.order')
      assert.equal(orders().length, 0)
      await click(shop, '주문하기')
      await click(shop, '주문 확정')
      await shop.getByRole('dialog', { name: '내 주문' }).getByText('주문 접수', { exact: true }).waitFor()
      await total(sibling, 0)
      const falseAlerts = await unrequested()
      assert.deepEqual(falseAlerts, [], 'the customer closed the review, not a background change')
      assert.equal(orders().length, 1)
      const db = JSON.parse(readFileSync(file))
      assert.equal(db.Orders.length, results.length + 1)
      assert.equal(db.Orders[0].Amount, 52000)
      results.push({
        transport,
        peer,
        external: alerts.length,
        voluntary: 3,
        submitted: 1,
        falseAlerts,
        orders: orders().length,
      })
      await Promise.all([shop.close(), sibling.close()])
    }
    assert.deepEqual(issues, [])
    return results
  } finally {
    await context.close()
    await app?.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
