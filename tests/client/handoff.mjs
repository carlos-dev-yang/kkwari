// A form can outlive a lost reply, or be removed before it arrives.
// Other screens complete the SAME read-only recovery. No app reload.
import assert from 'node:assert/strict'
import { suite, until, click, button, input, metric, amount, dialog, shot } from './support.mjs'
import { gate } from './network.mjs'
const attach = (p, value) => p.getByLabel('라이브 룸 화면', { exact: true }).selectOption(value)
const readers = (p, n) => p.getByText('화면 구독 ' + n + '개', { exact: true }).waitFor()
const draft = '두 화면의 저장 확인은 한 건입니다'
await suite(
  async ({ create, logs, db }) => {
    const p = await create('seoyun', 'room')
    const same = () =>
      p.evaluate(() => [
        performance.timeOrigin,
        document.body.dataset.engine,
        performance.getEntriesByType('mark').filter((e) => e.name.startsWith('kkwari.instance.')).length,
      ])
    const identity = await same()
    await attach(p, 'both')
    await readers(p, 4)
    const summary = p.locator('[data-summary]')
    const n = (path, kind = 'GET') => logs().filter((e) => e.kind === kind && e.path === '/v1/' + path).length
    const field = input(p, '게시글 내용')
    const lostPost = await gate(p, '**/v1/posts', { drop: true })
    const lostPostCheck = await gate(p, '**/v1/feed/operations/*', { drop: true })
    await field.fill(draft)
    await click(p, '게시하기')
    await lostPost.captured()
    await lostPostCheck.captured()
    await button(p.locator('[data-part=feed]'), '다시 확인').waitFor()
    await button(summary, '피드 결과 확인').waitFor({ timeout: 2600 })
    assert.equal(n('posts', 'POST'), 1)
    assert.equal(n('feed/operations/:id'), 1)
    assert.equal(await field.inputValue(), draft)
    assert.ok(await button(p, '게시하기').isDisabled())
    await click(p, '장바구니에 담기')
    await amount(p, 31000)
    assert.equal(await field.inputValue(), draft, 'a different task cannot acknowledge a post')
    const lostAgain = await gate(p, '**/v1/feed/operations/*', { drop: true })
    await click(summary, '피드 결과 확인')
    await lostAgain.captured()
    await button(summary, '피드 결과 확인').waitFor()
    assert.equal(n('feed/operations/:id'), 2)
    assert.equal(await field.inputValue(), draft)
    await shot(p, 'confirm-from-summary')
    await click(summary, '피드 결과 확인')
    await p.locator('[data-part=feed] article').filter({ hasText: draft }).waitFor()
    await until(
      async () => (await field.inputValue()) === '',
      'the original draft cleared on confirmed status from Vue',
      2200,
    )
    assert.equal(n('feed/operations/:id'), 3)
    assert.equal(n('posts', 'POST'), 1)
    assert.ok(await button(p, '게시하기').isEnabled())
    assert.equal(await button(summary, '피드 결과 확인').count(), 0)
    await field.fill('다른 초안')
    await click(summary, '집계 정지')
    await button(p, '실시간 재개').waitFor()
    assert.equal(await field.inputValue(), '다른 초안')
    await click(summary, '집계 재개')
    await button(p, '일시정지').waitFor()
    await p.getByRole('link', { name: /장바구니 1장/ }).click()
    await click(p, '주문하기')
    const r = dialog(p, '주문 확인')
    await amount(r, 31000)
    const lostOrder = await gate(p, '**/v1/orders', { drop: true, hold: true })
    const lostOrderCheck = await gate(p, '**/v1/store/operations/*', { drop: true })
    try {
      await click(r, '주문 확정')
      await lostOrder.captured()
      assert.equal(db().Orders.length, 1)
      // History navigation removes the active dialog and its owner, without
      // bypassing its modal controls or closing the Worker.
      await p.goBack()
      await readers(p, 4)
      await attach(p, 'off')
      await readers(p, 0)
      assert.equal(await p.locator('article').count(), 0)
      await lostOrder.release()
      await lostOrderCheck.captured()
      await readers(p, 0)
      assert.equal(n('store/operations/:id'), 1)
      await attach(p, 'summary')
      await readers(p, 1)
      await button(summary, '스토어 결과 확인').waitFor()
      await click(summary, '스토어 결과 확인')
      await summary.locator('[data-cart="0"]').waitFor()
      await button(summary, '스토어 결과 확인').waitFor({ state: 'detached' })
      await attach(p, 'both')
      await readers(p, 4)
      await amount(p, 0)
      await metric(p, 'revenueKrw', 31000)
      await metric(p, 'orderCount', 1)
      assert.equal(n('store/operations/:id'), 2)
      assert.equal(n('orders', 'POST'), 1)
      assert.equal(n('posts', 'POST'), 1)
      assert.equal(n('session'), 1)
      assert.equal(db().Orders.length, 1)
      assert.equal(db().Orders[0].Amount, 31000)
      assert.equal(db().Posts.filter((item) => item.Body === draft).length, 1)
      assert.deepEqual(await same(), identity)
      assert.equal(logs().filter((e) => e.kind === 'GET' && /\/(socket|stream)$/.test(e.path)).length, 2)
      return {
        posts: 1,
        orders: 1,
        lookups: 5,
        failedLookups: 3,
        additionalWrites: 0,
        confirmedByVue: 2,
        workerReplacements: 0,
      }
    } finally {
      for (const item of [lostOrder, lostOrderCheck, lostPost, lostPostCheck, lostAgain]) await item.release()
    }
  },
  { faults: ['reset'] },
)
