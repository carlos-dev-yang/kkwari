// A frozen process cannot answer. After resuming it we inspect all traffic,
// including messages that might have queued on an already-open connection.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import { suite, until, click, button, dialog, amount, ready, count, shot } from './support.mjs'
import { prices, localActions } from './expect.mjs'

await suite(async ({ create, name, context, logs, db, pid, signal }) => {
  const [shop, feed, live, room, vote] = await Promise.all(
    ['shop', 'feed', 'live', 'room', 'vote'].map((k) => create('seoyun', k)),
  )
  const clock = () => room.locator('[data-part=live]').getAttribute('data-clock')
  const identity = () => shop.locator('body').getAttribute('data-engine')
  const id = await identity()
  await click(shop, '블루 가든 담기')
  await amount(shop, prices.one)
  await amount(room, prices.one)
  await ready(shop)
  assert.equal(db().Carts.seoyun.Items.blue, 1)
  assert.equal(logs().filter((x) => x.kind === 'PUT' && x.path === '/v1/cart').length, 1)
  const counters = (p) =>
    p
      .locator('#kkwari-monitor dd')
      .evaluateAll((cells) =>
        Object.fromEntries(cells.map((c) => [c.dataset.counter, Number(c.textContent)])),
      )
  const reset = async (p) => {
    await click(p, '전송 기록')
    await click(p, '여기부터 측정')
    await click(p, '전송 기록 닫기')
  }
  // session identity, storefront, PUT cart. One socket opening.
  assert.deepEqual(await counters(shop), { command: 1, http: 3, open: 1, ws: 0 })
  await Promise.all([shop, feed, live, vote].map(reset))
  const startClock = await clock()
  await until(async () => (await clock()) !== startClock, 'live clock has a second sample')
  const store = db(),
    offset = logs().length,
    since = () => logs().slice(offset)
  const seen = []
  function record(r) {
    seen.push(r.method() + ' ' + new URL(r.url()).pathname)
  }
  context.on('request', record)
  const timings = []
  const before = await clock()
  const stopped = () =>
    execFileSync('ps', ['-o', 'state=', '-p', String(pid())], { encoding: 'utf8' })
      .trim()
      .startsWith('T')
  const began = performance.now()
  assert.ok(signal('SIGSTOP'))
  try {
    await until(stopped, 'Go stopped')
    for (let i = 0; i < 3; i++) {
      const t = performance.now()
      await click(shop, '주문하기')
      const review = dialog(shop, '주문 확인')
      await review.waitFor()
      await amount(review, prices.one)
      assert.ok(await button(review, '주문 확정').isEnabled())
      if (!i) await shot(shop, 'review-local')
      await click(review, '수량 수정')
      await review.waitFor({ state: 'detached' })
      await ready(shop)
      assert.equal(await button(shop, '주문 확정').count(), 0)
      assert.ok(await button(shop, '주문하기').isEnabled())
      assert.equal(await shop.getByText(/갱신되어 주문 확인/).count(), 0)
      timings.push(Math.round(performance.now() - t))
    }
    await click(feed, '인기순')
    await until(
      async () => (await button(feed, '인기순').getAttribute('aria-pressed')) === 'true',
      'local sort',
    )
    await click(live, '일시정지')
    await button(live, '실시간 재개').waitFor()
    assert.equal(await identity(), id)
    assert.ok(stopped())
    assert.deepEqual(since(), [])
  } finally {
    signal('SIGCONT')
  }
  const stoppedMs = Math.round(performance.now() - began)
  await until(async () => (await clock()) !== before, 'chart stream after SIGCONT')
  await wait(300)
  assert.deepEqual(db(), store)
  const local = count(since())
  const readings = await Promise.all([shop, feed, live].map(counters))
  assert.deepEqual(
    readings,
    [6, 1, 1].map((command) => ({ command, http: 0, open: 0, ws: 0 })),
  )
  await click(shop, '전송 기록')
  const panel = dialog(shop, '이 탭의 전송 기록')
  await panel.waitFor()
  assert.deepEqual(
    await panel.locator('li span:last-child').allTextContents(),
    Array(3).fill(['market.back', 'market.review']).flat(),
  )
  assert.doesNotMatch(await panel.innerText(), /seoyun|한서윤|@|sku|reference/)
  await shot(shop, 'zero-traffic')
  await click(shop, '전송 기록 닫기')
  assert.deepEqual(since(), [])
  assert.deepEqual(seen, [])
  context.off('request', record)
  const cast = vote.locator('article[data-sku=blue] button')
  await cast.click()
  await until(async () => (await cast.getAttribute('aria-pressed')) === 'true', 'WS vote accepted')
  const controls = since().filter((x) => x.kind === 'WS')
  assert.equal(controls.length, 1)
  assert.deepEqual(await counters(vote), { command: 1, http: 0, open: 0, ws: 1 })
  assert.equal(controls[0].path, '/v1/gallery/socket')
  assert.ok(controls[0].bytes > 0)
  console.error(name, 'local', JSON.stringify(local), 'Go stopped', stoppedMs, 'ms')
  return {
    localActions,
    readings,
    cycles: timings.length,
    roundtripIncludingPaintMs: timings,
    stoppedMs,
    local,
    browserRequests: seen.length,
    controls: { cartWrites: 1, ws: controls.length, wsBytes: controls[0].bytes },
  }
})
