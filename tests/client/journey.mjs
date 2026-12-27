import assert from 'node:assert/strict'
import { suite, click, button, dialog, input, amount, metric, until, shot } from './support.mjs'
import { prices } from './expect.mjs'

const text = (p, s) => p.getByText(s, { exact: false }).first().waitFor()
const post = '푸른 잎 <em>새 작품</em> 🌿'
const draft = '작성 중인 문장 그대로'
const reply = '종이 결이 좋아요!'
const entry = (p) => p.locator('article').filter({ hasText: post })
const review = (p) => dialog(p, '주문 확인')
const total = (p, n, v) => Promise.all([metric(p, 'orderCount', n), metric(p, 'revenueKrw', v)])
const revision = (p) => p.locator('main').getAttribute('data-revision')

await suite(async ({ name, create, db, logs }) => {
  const [shop, peer, room, feed, other, live, outsider] = await Promise.all([
    create('seoyun', 'shop'),
    create('seoyun', 'shop?transport=sse'),
    create('seoyun', 'room'),
    create('seoyun', 'feed'),
    create('daon', 'feed?transport=sse'),
    create('daon', 'live?transport=ws'),
    create('daon', 'shop'),
  ])
  const channels = logs().filter((x) => /\/(socket|stream)$/.test(x.path))
  assert.ok(channels.some((x) => x.path === '/v1/live/socket'))
  assert.ok(channels.some((x) => x.path === '/v1/changes/stream'))
  const ids = await Promise.all(
    [shop, peer, room, feed, other, live, outsider].map((p) => p.locator('body').getAttribute('data-engine')),
  )
  assert.equal(new Set(ids).size, 7, 'independent tab identities')
  await total(room, 0, 0)
  await total(live, 0, 0)
  await click(room, '장바구니에 담기')
  await Promise.all([shop, peer, room].map((p) => amount(p, prices.one)))
  await click(shop, '주문하기')
  await review(shop).waitFor()
  await click(peer, '블루 가든 한 장 더하기')
  await review(shop).waitFor({ state: 'detached' })
  await text(shop, '장바구니가 갱신되어 주문 확인을 닫았습니다')
  await Promise.all([shop, peer, room].map((p) => amount(p, prices.two)))
  await amount(outsider, 0)
  assert.equal(db().Orders?.length ?? 0, 0)
  assert.deepEqual(db().Carts.seoyun.Items, { blue: 2 })
  assert.deepEqual(db().Carts.daon.Items, {})
  await click(shop, '안내 닫기')
  await click(shop, '주문하기')
  await amount(review(shop), prices.two)
  await text(review(shop), '무료')
  await click(shop, '주문 확정')
  const history = dialog(shop, '내 주문')
  await text(history, '주문 접수')
  await text(history, '56,000원')
  assert.equal(await shop.locator('.review-change').count(), 0)
  await Promise.all([
    amount(peer, 0),
    amount(room, 0),
    total(room, 1, prices.two),
    total(live, 1, prices.two),
  ])
  const first = db()
  assert.equal(first.Orders.length, 1)
  const [{ Number: number, Account: buyer, Stage: stage, Amount: paid, Items: items }] = first.Orders
  assert.deepEqual([buyer, stage, paid, items], ['seoyun', 'ordered', prices.two, { blue: 2 }])
  assert.equal(first.Available.blue, 82)
  assert.deepEqual(await live.locator('tr[data-sku=blue] td').allInnerTexts(), ['2', '56,000원', '82'])
  await click(outsider, '내 주문')
  await dialog(outsider, '내 주문').waitFor()
  assert.ok(!(await dialog(outsider, '내 주문').textContent()).includes(number))
  await click(dialog(outsider, '내 주문'), '닫기')
  console.error(name, 'order committed; sibling tabs and live agree')
  await shot(shop, 'order-confirmed')

  const draftInput = input(other, '게시글 내용')
  await draftInput.fill(draft)
  const node = await draftInput.elementHandle()
  await draftInput.evaluate((el) => el.setSelectionRange(2, 5))
  await input(feed, '게시글 내용').fill(post)
  await click(feed, '작품 첨부')
  await click(dialog(feed, '작품 첨부'), '블루 가든 28,000원')
  await click(feed, '게시하기')
  await Promise.all([feed, other, room].map((p) => entry(p).waitFor()))
  assert.equal(await node.inputValue(), draft)
  assert.deepEqual(
    await node.evaluate((el) => [el === document.activeElement, el.selectionStart, el.selectionEnd]),
    [true, 2, 5],
  )
  assert.equal(await button(entry(other), '글 삭제').count(), 0)
  assert.equal(await entry(other).locator('em').count(), 0)
  await click(entry(other), '좋아요 0')
  await Promise.all([room, feed, other].map((p) => button(entry(p), '좋아요 1').waitFor()))
  assert.equal(await button(entry(other), '좋아요 1').getAttribute('aria-pressed'), 'true')
  assert.equal(await button(entry(feed), '좋아요 1').getAttribute('aria-pressed'), 'false')
  await click(entry(other), '댓글 0')
  await input(entry(other), '댓글 내용').fill(reply)
  await click(entry(other), '등록')
  await button(entry(feed), '댓글 1').waitFor()
  await click(entry(feed), '댓글 1')
  await text(entry(feed), reply)
  const saved = db().Posts.filter((p) => p.Body === post)
  assert.equal(saved.length, 1)
  const [{ Account: author, Hearts: hearts, Comments: comments, SKU: sku, ID: postID }] = saved
  assert.deepEqual(
    [author, sku, hearts, comments.map((c) => [c.Account, c.Body])],
    ['seoyun', 'blue', { daon: true }, [['daon', reply]]],
  )
  await Promise.all([room, live].map((p) => metric(p, 'actionCount', 3)))
  assert.equal(await node.inputValue(), draft)
  await shot(feed, 'conversation')
  await shot(room, 'room-active')
  console.error(name, 'comments, visibility and draft agree')
  for (const m of [5, 15, 1]) {
    await click(live, m + '분')
    await until(
      async () => (await button(live, m + '분').getAttribute('aria-pressed')) === 'true',
      'switch window ' + m,
    )
    await text(live, m + '초 단위')
    await total(live, 1, prices.two)
    await metric(live, 'actionCount', 3)
  }
  await click(live, '일시정지')
  await button(live, '실시간 재개').waitFor()
  const frozen = await revision(live)
  await click(shop, '주문 취소')
  await click(shop, '취소 확정')
  await text(history, '취소 완료')
  await click(entry(feed), '글 삭제')
  await click(feed, '삭제 확정')
  await Promise.all([other, feed, room].map((p) => entry(p).waitFor({ state: 'detached' })))
  await total(room, 0, 0)
  await metric(room, 'actionCount', 4)
  await total(live, 1, prices.two)
  await metric(live, 'actionCount', 3)
  assert.equal(await revision(live), frozen)
  await live.locator('[data-metric=revenueKrw]').click()
  const slider = live.getByRole('slider')
  await slider.press('Home')
  assert.equal(await slider.getAttribute('aria-valuenow'), '0')
  await slider.press('End')
  assert.equal(await slider.getAttribute('aria-valuenow'), '59')
  await shot(live, 'chart-frozen')
  await click(live, '실시간 재개')
  await total(live, 0, 0)
  await metric(live, 'actionCount', 4)
  const final = db()
  assert.equal(final.Orders.length, 1)
  assert.equal(final.Orders[0].Stage, 'cancelled')
  assert.equal(final.Available.blue, 84)
  assert.ok(!final.Posts.some((p) => p.ID === postID))
  assert.deepEqual(
    final.Events.map((x) => x.Kind),
    ['order', 'publish', 'like', 'comment', 'cancel', 'delete'],
  )
  assert.equal(Object.keys(final.Operations).length, 8)
  const writes = logs()
    .filter((x) => x.kind !== 'GET')
    .map((x) => x.actor + ' ' + x.kind + ' ' + x.path)
  assert.deepEqual(writes, [
    'seoyun PUT /v1/cart',
    'seoyun PUT /v1/cart',
    'seoyun POST /v1/orders',
    'seoyun POST /v1/posts',
    'daon PUT /v1/posts/' + postID + '/like',
    'daon POST /v1/posts/' + postID + '/comments',
    'seoyun POST /v1/orders/' + number + '/cancel',
    'seoyun DELETE /v1/posts/' + postID,
  ])
  return {
    writes,
    orders: first.Orders.length,
    paid,
    stockAfterOrder: first.Available.blue,
    stockAfterCancel: final.Available.blue,
    initialChannels: channels.map((x) => x.path),
    comments: comments.length,
    activity: final.Events.map((x) => x.Kind),
    frozenAndResumed: true,
  }
})
