// A real refusal in one task must discard all task capabilities in that
// application. A different tab, with the same account, is independent.
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { suite, click, button, input, amount, until } from './support.mjs'
import { gate } from './network.mjs'

await suite(
  async ({ create, logs, db }) => {
    const [room, shop] = await Promise.all([create('seoyun', 'room'), create('seoyun', 'shop')])
    const text = '권한 확인 뒤에는 숨길 초안'
    const draft = input(room, '게시글 내용')
    await draft.fill(text)
    const held = await gate(room, '**/v1/store', { mayCancel: true })
    try {
      await click(shop, '블루 가든 담기')
      await amount(shop, 31000)
      await held.captured()
      const before = db()
      await room.route(
        '**/v1/posts',
        (r) => r.continue({ headers: { ...r.request().headers(), authorization: 'invalid-demo-header' } }),
        { times: 1 },
      )
      const denied = room.waitForResponse((r) => r.url().endsWith('/v1/posts') && r.status() === 401)
      await click(room, '게시하기')
      await denied
      await room
        .getByText(/접근 권한이 바뀌었/)
        .first()
        .waitFor()
      await until(
        async () => (await room.locator('[data-total],[data-metric],article').count()) === 0,
        'related panels cleared',
      )
      const late = await held.release()
      await wait(240)
      assert.equal(await draft.count(), 0, 'revoked draft is gone')
      assert.equal(await room.locator('[data-total],[data-metric],article').count(), 0)
      assert.equal(await button(room, '게시하기').count(), 0)
      assert.equal(await button(room, '다시 연결').count(), 1)
      assert.equal(await room.locator('body').getAttribute('data-runtime'), 'revoked')
      assert.equal(logs().filter((x) => x.path === '/v1/posts').length, 1)
      assert.equal(logs().filter((x) => x.path === '/v1/session').length, 2, 'no automatic reopening')
      assert.deepEqual(db(), before)
      await click(shop, '블루 가든 한 장 더하기')
      await amount(shop, 56000)
      assert.equal(await room.locator('[data-total],[data-metric],article').count(), 0)
      assert.equal(await draft.count(), 0)
      return { denied: 401, releasedTasks: 3, lateRead: late, otherTab: 56000, automaticReopens: 0 }
    } finally {
      await held.release()
    }
  },
  { faults: ['denied'] },
)
