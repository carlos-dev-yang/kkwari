// Keep the actual tab, Wasm, cart and database. Change ONLY Go's delivery
// terms between process starts. A price-only comparison must fail this test.
import assert from 'node:assert/strict'
import { suite, click, button, dialog, amount, shot } from './support.mjs'

await suite(
  async ({ create, stop, start, logs, db, origins }) => {
    const page = await create('seoyun', 'shop')
    assert.equal(page.url(), origins.seoyun + '/shop')
    assert.match(await page.title(), /스토어/)
    assert.equal(await page.locator('vite-error-overlay, nextjs-portal, #webpack-dev-server-client-overlay').count(), 0)
    const review = dialog(page, '주문 확인')
    const orders = () => logs().filter((r) => r.path === '/v1/orders' && r.kind === 'POST').length
    const engine = () => page.locator('body').getAttribute('data-engine')
    const initial = await engine()
    assert.ok(initial)

    await click(page, '블루 가든 담기')
    await amount(page, 31000)
    await click(page, '블루 가든 한 장 더하기')
    await amount(page, 56000)
    await click(page, '주문하기')
    await amount(review, 56000)
    await review.getByText('기본 3,000원 · 50,000원 이상 무료', { exact: true }).waitFor()
    assert.ok(await button(review, '주문 확정').isEnabled())
    const original = db().Carts.seoyun.Version
    await shot(page, 'terms-review')

    // Stop while the modal is still visible. No user input should be needed
    // to invalidate the old approval once the new policy becomes known.
    await stop()
    await page.locator('#network').waitFor()
    await review.getByRole('status').filter({ hasText: '최신 금액' }).waitFor()
    assert.ok(await button(review, '주문 확정').isDisabled())
    await start({ freeFromKrw: 55000 })
    await page.locator('#network').waitFor({ state: 'hidden' })
    await review.waitFor({ state: 'detached' })
    await page.locator('.review-change').waitFor()
    await amount(page, 56000)
    assert.equal(orders(), 0)
    assert.equal(db().Orders?.length ?? 0, 0)
    assert.equal(db().Carts.seoyun.Version, original + 1)
    assert.equal(db().Available.blue, 84)
    assert.equal(await engine(), initial)
    await shot(page, 'terms-invalidated')

    await click(page, '안내 닫기')
    await click(page, '주문하기')
    await amount(review, 56000)
    await review.getByText('기본 3,000원 · 55,000원 이상 무료', { exact: true }).waitFor()
    await click(review, '주문 확정')
    await dialog(page, '내 주문').waitFor()
    const state = db()
    assert.equal(orders(), 1)
    assert.equal(state.Orders.length, 1)
    assert.equal(state.Orders[0].Amount, 56000)
    assert.equal(state.Orders[0].Delivery.freeFromKrw, 55000)
    assert.equal(state.Available.blue, 82)
    assert.equal(await engine(), initial)
    await shot(page, 'terms-saved')
    return { old: 56000, current: 56000, reviewedAgain: true, orders: orders(), workerRetained: true }
  },
  { restart: true, faults: ['socket', 'offline'] },
)
