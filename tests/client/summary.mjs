// Use the shipped summary, Worker, Wasm and Go. The second tab only changes
// quantity. A held read cannot authorize a write for an earlier review.
import assert from 'node:assert/strict'
import { suite, amount, click, button, until, shot } from './support.mjs'
import { gate } from './network.mjs'

await suite(async ({ create, logs, db }) => {
  const room = await create('seoyun', 'room')
  const other = await create('seoyun', 'shop')
  const summary = room.locator('[data-summary]')
  const layout = (value) => room.getByLabel('라이브 룸 화면', { exact: true }).selectOption(value)
  const show = (amount, shipping) =>
    summary.locator(`[data-cart="${amount}"][data-shipping="${shipping}"]`).waitFor()
  const observers = (n) => room.getByText(`화면 구독 ${n}개`, { exact: true }).waitFor()
  const available = (label) => until(() => button(summary, label).isEnabled(), label)
  const counters = () => room.locator('#kkwari-monitor dd').evaluateAll((cells) =>
    Object.fromEntries(cells.map((c) => [c.dataset.counter, Number(c.textContent)])),
  )
  await layout('both')
  await observers(4)
  await show(0, 0)
  assert.ok(await button(summary, '금액 검토').isDisabled())
  await click(room, '장바구니에 담기')
  await Promise.all([amount(room, 31000), amount(other, 31000), show(31000, 3000)])
  await available('금액 검토')
  await summary.getByText('배송비 3,000원', { exact: true }).waitFor()
  await layout('summary')
  await observers(1)
  await click(room, '전송 기록')
  await click(room, '여기부터 측정')
  await click(room, '전송 기록 닫기')
  const offset = logs().length
  await click(summary, '금액 검토')
  await available('주문 확정')
  await show(31000, 3000)
  await summary.getByText('상품 금액 28,000원', { exact: true }).waitFor()
  await summary.getByText('기본 3,000원 · 50,000원 이상 무료', { exact: true }).waitFor()
  await shot(room, 'summary-review')
  await layout('off')
  await observers(0)
  await layout('summary')
  await observers(1)
  await available('주문 확정')
  await click(summary, '수량 수정')
  await available('금액 검토')
  assert.equal(await button(summary, '주문 확정').count(), 0)
  await show(31000, 3000)
  assert.deepEqual(await counters(), { command: 2, http: 0, open: 0, ws: 0 })
  assert.deepEqual(logs().slice(offset).filter((e) => e.path.startsWith('/v1/')), [])
  await summary.evaluate((root) => {
    const frames = []
    const observer = new MutationObserver(() => {
      const shown = root.querySelector('[data-cart]')
      if (shown) frames.push([Number(shown.dataset.cart), Number(shown.dataset.shipping)])
    })
    observer.observe(root, { attributes: true, childList: true, subtree: true })
    globalThis.summaryFrames = () => { observer.disconnect(); return frames }
  })
  await click(summary, '금액 검토')
  await available('주문 확정')
  const held = await gate(room, '**/v1/store')
  try {
    await click(other, '블루 가든 한 장 더하기')
    await held.captured()
    await amount(other, 56000)
    await until(() => button(summary, '주문 확정').isDisabled(), 'withdraw old order')
    await show(31000, 3000)
    assert.ok(await button(summary, '수량 수정').isEnabled())
  } finally {
    await held.release()
  }
  await show(56000, 0)
  await available('금액 검토')
  assert.equal(await button(summary, '주문 확정').count(), 0)
  await summary.getByText('배송비 무료', { exact: true }).waitFor()
  const frames = await room.evaluate(() => globalThis.summaryFrames())
  assert.deepEqual([...new Set(frames.map((f) => f.join('/')))], ['31000/3000', '56000/0'])
  assert.equal(db().Orders?.length ?? 0, 0)
  await room.setViewportSize({ width: 320, height: 650 })
  await click(summary, '금액 검토')
  await available('주문 확정')
  await summary.getByText('상품 금액 56,000원', { exact: true }).waitFor()
  assert.ok(await room.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await shot(room, 'summary-mobile')
  await click(summary, '주문 확정')
  await show(0, 0)
  await summary.getByRole('status').filter({ hasText: '주문을 접수했습니다.' }).waitFor()
  await amount(other, 0)
  await until(() => button(summary, '금액 검토').isDisabled(), 'empty cart')
  assert.deepEqual(db().Orders.map((o) => [o.Account, o.Amount, o.Items]), [['seoyun', 56000, { blue: 2 }]])
  assert.equal(logs().filter((e) => e.kind === 'POST' && e.path === '/v1/orders').length, 1)
  return { amounts: [[31000, 3000], [56000, 0]], localCommands: 2, localIO: 0, order: 56000 }
})
