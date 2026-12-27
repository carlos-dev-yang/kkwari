// Delay a genuine GET after Go has read the database. No substitute data.
import assert from 'node:assert/strict'
import { suite, click, dialog, amount, ready, button, count } from './support.mjs'
import { gate } from './network.mjs'
import { prices } from './expect.mjs'
await suite(async ({ name, create, logs, db }) => {
  const [p, peer] = await Promise.all([create('seoyun', 'shop'), create('seoyun', 'shop')])
  await click(p, '블루 가든 담기')
  await Promise.all([amount(p, prices.one), amount(peer, prices.one)])
  await ready(p)
  const hold = await gate(p, '**/v1/store')
  let evidence
  try {
    await click(peer, '블루 가든 한 장 더하기')
    await amount(peer, prices.two)
    await hold.captured()
    const n = logs().length
    const t = performance.now()
    await click(p, '주문하기')
    await dialog(p, '주문 확인').waitFor({ timeout: 1200 })
    await amount(dialog(p, '주문 확인'), prices.one)
    await dialog(p, '주문 확인')
      .getByRole('status')
      .filter({ hasText: '최신 금액' })
      .waitFor({ timeout: 1000 })
    assert.ok(await button(p, '주문 확정').isDisabled(), 'cannot submit a stale total')
    await click(p, '수량 수정')
    await dialog(p, '주문 확인').waitFor({ state: 'detached', timeout: 1200 })
    assert.ok(await button(p, '주문하기').isEnabled())
    assert.deepEqual(logs().slice(n), [])
    evidence = { elapsedMs: Math.round(performance.now() - t), outgoing: count(logs().slice(n)) }
  } finally {
    await hold.release()
  }
  await amount(p, prices.two)
  assert.equal(db().Orders?.length ?? 0, 0)
  assert.equal(await p.locator('.review-change').count(), 0)
  console.error(name, JSON.stringify(evidence))
  return evidence
})
