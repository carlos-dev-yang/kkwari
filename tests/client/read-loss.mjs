import assert from 'node:assert/strict'
import { suite, click, button, dialog, amount, until, count, shot } from './support.mjs'
import { prices } from './expect.mjs'
await suite(
  async ({ create, db, logs }) => {
    const [a, b] = await Promise.all([create('seoyun', 'shop'), create('seoyun', 'shop')])
    await click(a, '블루 가든 담기')
    await amount(a, prices.one)
    await amount(b, prices.one)
    const release = Promise.withResolvers()
    const done = Promise.withResolvers()
    let error,
      gets = 0
    await a.route(
      '**/v1/store',
      async (route) => {
        try {
          const r = await route.fetch({ maxRetries: 0, maxRedirects: 0 })
          assert.equal(r.status(), 200)
          if (++gets === 1) return await route.abort('connectionreset')
          await release.promise
          await route.fulfill({ response: r })
          done.resolve()
        } catch (e) {
          error = e
          done.resolve()
        }
      },
      { times: 2 },
    )
    const mark = logs().length
    let outbound
    try {
      await click(b, '블루 가든 한 장 더하기')
      await amount(b, prices.two)
      await until(() => error || gets === 2, 'second automatic observation after lost background GET')
      if (error) throw error
      assert.equal(
        logs()
          .slice(mark)
          .filter((x) => x.path === '/v1/store').length,
        2,
      )
      const cut = logs().length
      await amount(a, prices.one)
      assert.ok(await button(a, '주문하기').isEnabled(), 'review must remain local even after a lost GET')
      assert.ok(await button(a, '블루 가든 한 장 더하기').isDisabled())
      await click(a, '주문하기')
      await amount(dialog(a, '주문 확인'), prices.one)
      assert.ok(await button(a, '주문 확정').isDisabled())
      await shot(a, 'review-held')
      await click(a, '수량 수정')
      await dialog(a, '주문 확인').waitFor({ state: 'detached' })
      outbound = count(logs().slice(cut))
      assert.deepEqual(outbound, { http: 0, ws: 0 })
    } finally {
      release.resolve()
      if (gets === 2) await done.promise
    }
    if (error) throw error
    await amount(a, prices.two)
    await until(async () => button(a, '블루 가든 한 장 더하기').isEnabled(), 'write restored')
    assert.equal(await a.locator('.review-change').count(), 0)
    assert.equal(db().Orders?.length ?? 0, 0)
    assert.equal(
      logs()
        .slice(mark)
        .filter((x) => x.path === '/v1/store').length,
      2,
    )
    return {
      lost: 1,
      backgroundReads: gets,
      localOutgoing: outbound,
      old: prices.one,
      current: prices.two,
      writesOnRefresh: 0,
    }
  },
  { faults: ['reset'] },
)
