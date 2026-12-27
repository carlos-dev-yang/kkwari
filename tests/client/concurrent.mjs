import assert from 'node:assert/strict'
import { suite, click, button, dialog, input, amount, metric, until, shot } from './support.mjs'
import { prices } from './expect.mjs'
import { gate, watchTotals } from './network.mjs'

await suite(async ({ name, create, logs, db }) => {
  const [room, peer, third] = await Promise.all([
    create('seoyun', 'room'),
    create('seoyun', 'shop'),
    create('daon', 'feed'),
  ])
  const hold = await gate(room, '**/v1/cart')
  const text = '주문 대기 중에도 피드 갱신'
  let parallelMs
  try {
    await click(room, '장바구니에 담기')
    await hold.captured()
    const before = performance.now()
    assert.deepEqual(db().Carts.seoyun.Items, { blue: 1 })
    assert.ok(await button(room, '장바구니에 담기').isDisabled())
    await input(room, '게시글 내용').fill(text)
    await click(room, '게시하기')
    await third.getByText(text, { exact: true }).waitFor({ timeout: 2200 })
    await metric(room, 'actionCount', 1)
    await click(room, '일시정지')
    await button(room, '실시간 재개').waitFor()
    parallelMs = Math.round(performance.now() - before)
    assert.equal(db().Posts.filter((p) => p.Body === text).length, 1)
    assert.equal(logs().filter((x) => x.kind === 'PUT' && x.path === '/v1/cart').length, 1)
    await amount(peer, prices.one)
    await click(peer, '블루 가든 한 장 더하기')
    await amount(peer, prices.two)
    assert.ok(await button(room, '장바구니에 담기').isDisabled())
    await shot(room, 'concurrent')
  } finally {
    await hold.release()
  }
  await amount(room, prices.two)
  assert.ok(await button(room, '장바구니에 담기').isEnabled())
  await click(room, '실시간 재개')

  // A suspended GET for 3 must not overwrite a later notification for 4.
  const older = await gate(peer, '**/v1/store')
  await click(peer, '주문하기')
  await dialog(peer, '주문 확인').waitFor()
  await watchTotals(peer)
  try {
    await click(room, '장바구니에 담기')
    await older.captured()
    await amount(room, 84000)
    assert.ok(await button(peer, '주문 확정').isDisabled())
    await click(room, '장바구니에 담기')
    await amount(room, 112000)
    assert.deepEqual(db().Carts.seoyun.Items, { blue: 4 })
    // A byte from the next second establishes that messages on the loopback
    // have had time to arrive while the deliberately older GET is still held.
    const clock = () => room.locator('[data-part=live]').getAttribute('data-clock')
    const last = await clock()
    await until(async () => (await clock()) !== last, 'next live sample', 2200)
  } finally {
    await older.release()
  }
  await amount(peer, 112000)
  await dialog(peer, '주문 확인').waitFor({ state: 'detached' })
  await peer.locator('.review-change').waitFor()
  const totals = await peer.evaluate(() => globalThis.readTotals())
  assert.ok(!totals.includes('84000'), 'superseded GET flashed in UI')
  assert.ok(totals.includes('112000'))
  assert.equal(logs().filter((x) => x.kind === 'PUT' && x.path === '/v1/cart').length, 4)
  assert.equal(db().Orders?.length ?? 0, 0)
  console.error(name, 'independent tasks', parallelMs, 'ms, observed totals', totals.join(','))
  return {
    parallelMs,
    totals,
    postCount: db().Posts.filter((p) => p.Body === text).length,
    finalQuantity: db().Carts.seoyun.Items.blue,
  }
})
