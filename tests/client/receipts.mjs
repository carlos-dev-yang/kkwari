// No synthetic successes. Observe Go's durable ledger before losing both
// the first response and the automatic receipt, then ask for status once.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { renameSync, mkdirSync, rmdirSync } from 'node:fs'
import { suite, click, button, dialog, input, amount, until, shot } from './support.mjs'
import { gate } from './network.mjs'

await suite(
  async ({ create, dir, logs, db, name }) => {
    const [shop, feed, peer] = await Promise.all([
      create('seoyun', 'shop'),
      create('seoyun', 'feed'),
      create('daon', 'room'),
    ])
    const byPath = (path, method = 'GET') => logs().filter((e) => e.kind === method && e.path === path).length
    const orders = () => byPath('/v1/orders', 'POST')
    const posts = () => byPath('/v1/posts', 'POST')
    const queries = (type) => byPath('/v1/' + type + '/operations/:id')
    await click(shop, '블루 가든 담기')
    await amount(shop, 31000)
    await click(shop, '주문하기')
    const missingOrder = await gate(shop, '**/v1/orders', { drop: true })
    const missingStatus = await gate(shop, '**/v1/store/operations/*', { drop: true })
    await click(shop, '주문 확정')
    await missingOrder.captured()
    await missingStatus.captured()
    await button(shop, '다시 확인').waitFor()
    assert.equal(await shop.locator('dialog:visible').count(), 0)
    assert.ok(await button(shop, '주문하기').isDisabled())
    await shop.getByText(/저장 여부가 아직 확인되지/).waitFor()
    assert.equal(db().Orders.length, 1)
    assert.equal(db().Available.blue, 83)
    assert.equal(orders(), 1)
    assert.equal(queries('store'), 1)
    await shot(shop, 'unknown-order')
    await click(shop, '다시 확인')
    await dialog(shop, '내 주문').getByText('주문 접수', { exact: true }).waitFor()
    await click(dialog(shop, '내 주문'), '닫기')
    await amount(shop, 0)
    assert.equal(orders(), 1)
    assert.equal(queries('store'), 2)

    const lostPost = await gate(feed, '**/v1/posts', { drop: true })
    const lostCheck = await gate(feed, '**/v1/feed/operations/*', { drop: true })
    const draft = '기록은 한 번만 저장합니다 🌱'
    const field = input(feed, '게시글 내용')
    await field.fill(draft)
    await click(feed, '게시하기')
    await lostPost.captured()
    await lostCheck.captured()
    await button(feed, '다시 확인').waitFor()
    await peer.getByText(draft, { exact: true }).waitFor()
    assert.equal(await field.inputValue(), draft)
    assert.ok(await button(feed, '게시하기').isDisabled())
    assert.equal(posts(), 1)
    assert.equal(queries('feed'), 1)
    await click(feed, '다시 확인')
    await feed.locator('article').filter({ hasText: draft }).waitFor()
    await until(async () => (await field.inputValue()) === '', 'draft cleared on confirmed publish')
    assert.equal(posts(), 1)
    assert.equal(queries('feed'), 2)
    assert.equal(db().Posts.filter((p) => p.Body === draft).length, 1)
    console.error(name, 'one order, one post, four lost replies')
    for (const item of [missingOrder, missingStatus, lostPost, lostCheck]) await item.release()

    // Force a real atomic replace to fail in this test's private directory.
    // The original file is restored unchanged. No backend failure flag exists.
    const path = join(dir, 'store.json')
    const before = db()
    const rejected = shop.waitForResponse((r) => r.url().endsWith('/v1/cart') && r.status() === 503)
    renameSync(path, path + '.saved')
    mkdirSync(path)
    try {
      await click(shop, '여름의 해안 담기')
      await rejected
    } finally {
      rmdirSync(path)
      renameSync(path + '.saved', path)
    }
    await button(shop, '다시 확인').waitFor()
    assert.deepEqual(db(), before)
    await amount(shop, 0)
    assert.ok(await button(shop, '주문하기').isDisabled())
    await click(shop, '다시 확인')
    await until(async () => await button(shop, '여름의 해안 담기').isEnabled(), 'manual refresh')
    assert.equal(byPath('/v1/cart', 'PUT'), 2)
    assert.deepEqual(db(), before)
    await click(shop, '여름의 해안 담기')
    await amount(shop, 35000)
    assert.deepEqual(db().Carts.seoyun.Items, { coast: 1 })
    assert.equal(orders(), 1)
    assert.equal(posts(), 1)
    assert.equal(byPath('/v1/cart', 'PUT'), 3)
    return {
      droppedCommittedReplies: 2,
      droppedQueries: 2,
      orderWrites: orders(),
      postWrites: posts(),
      statusReads: queries('store') + queries('feed'),
      rejectedSave: 503,
      automaticWriteReplays: 0,
      manualCartRetry: 1,
    }
  },
  { faults: ['save', 'reset'] },
)
