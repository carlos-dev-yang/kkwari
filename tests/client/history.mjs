// Real store, Worker, Wasm and durable order writes. The API client below
// is another customer tab's workload. It never supplies values to the UI.
import assert from 'node:assert/strict'
import { suite, click, button, dialog, amount, ready, until, shot, mobile } from './support.mjs'
import { gate } from './network.mjs'
import { queryRoom } from './history-room.mjs'

const stages = { ordered: '주문 접수', cancelled: '취소 완료', printing: '제작 중', shipped: '발송 완료' }
async function write(origin, method, path, body) {
  const response = await fetch(origin + '/v1/' + path, {
    method, headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  assert.equal(response.status, 200, method + ' ' + path)
  await response.body.cancel()
}
async function purchase(origin, n) {
  await write(origin, 'PUT', 'cart', {
    sku: 'blue', quantity: 1, cartRevision: 2 * n - 1, reference: 'cart' + n,
  })
  await write(origin, 'POST', 'orders', {
    cartRevision: 2 * n, dueKrw: 31000, reference: 'buy' + n,
  })
}
const purchases = (db, actor) => db().Orders.filter((o) => o.Account === actor).reverse()
const history = (page) => dialog(page, '내 주문')
const revision = (page) => page.locator('main').getAttribute('data-revision')
const id = (page) => page.locator('body').getAttribute('data-engine')
const queries = (logs) => logs().filter((e) => e.kind === 'GET' && e.path === '/v1/orders')
async function denyOnce(page, path) {
  await page.route('**/v1/' + path, (route) => route.continue({
    headers: { ...route.request().headers(), authorization: 'invalid-demo-header' },
  }), { times: 1 })
}
async function revoked(page) {
  await page.locator('body[data-runtime=revoked]').waitFor()
  assert.equal(await page.locator('[data-order],[data-total],[data-metric],article').count(), 0)
  assert.equal(await button(page, '다시 연결').count(), 1)
}
async function compare(page, saved) {
  const orders = history(page).locator('[data-order]')
  await until(async () => await orders.count() === saved.length, 'ordered page length')
  const actual = await orders.evaluateAll((nodes) => nodes.map((li) => [
    li.dataset.order, li.querySelector('strong').textContent,
    li.querySelector('h3').textContent, li.querySelector('span').textContent,
  ]))
  const want = saved.map((o) => {
    assert.equal(o.Amount, 31000)
    assert.deepEqual(o.Items, { blue: 1 })
    return [o.Number, stages[o.Stage], '블루 가든 × 1', '31,000원']
  })
  assert.deepEqual(actual, want)
  return actual.map(([number]) => number)
}
const frames = (page) =>
  page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))

async function ordersWhileOffline({ create, db, logs, start, stop, origins }) {
  const { seoyun, daon } = origins
  await purchase(seoyun, 1)
  const p = await create('seoyun', 'shop?transport=sse')
  const instance = await id(p)
  await click(p, '내 주문')
  await compare(p, purchases(db, 'seoyun'))
  await button(history(p), '전체 주문 보기').waitFor({ timeout: 1800 })
  await click(history(p), '닫기')
  assert.equal(queries(logs).length, 0)

  // Stop the actual Go listener, keep the same tab and hold reauthorization.
  // No store frame can cover the extra 31 orders and old cancellation.
  const reconnect = Promise.withResolvers()
  await p.route('**/v1/session', async (r) => {
    await reconnect.promise
    await r.continue()
  }, { times: 1 })
  await stop()
  await p.locator('#network').waitFor()
  await start()
  try {
    await purchase(daon, 1)
    for (let i = 2; i <= 31; i++) await purchase(seoyun, i)
    await write(seoyun, 'POST', 'orders/F000003/cancel', { reference: 'cancel-first' })
    await purchase(seoyun, 32)
    assert.ok(await p.locator('#network').isVisible())
  } finally {
    reconnect.resolve()
  }
  await p.locator('#network').waitFor({ state: 'hidden' })
  assert.equal(await id(p), instance)
  await click(p, '블루 가든 담기')
  await amount(p, 31000)
  await ready(p)
  const saved = purchases(db, 'seoyun')
  assert.equal(saved.length, 32)
  assert.equal(saved.at(-1).Stage, 'cancelled')
  await click(p, '내 주문')
  await compare(p, saved.slice(0, 30))
  assert.equal(queries(logs).length, 0)
  return { p, instance, saved }
}

async function reviewAndPage({ p, instance, saved }, logs) {
  const first = await gate(p, '**/v1/orders')
  try {
    const before = await revision(p)
    await click(history(p), '전체 주문 보기')
    await first.captured()
    assert.equal(await revision(p), before)
    assert.equal(await p.locator('main').getAttribute('aria-busy'), 'false')
    const offset = logs().length
    await click(history(p), '장바구니 검토')
    const review = dialog(p, '주문 확인')
    await amount(review, 31000)
    assert.ok(await button(review, '주문 확정').isEnabled())
    await click(review, '수량 수정')
    await review.waitFor({ state: 'detached' })
    await history(p).getByRole('status').filter({ hasText: '조회 중' }).waitFor()
    assert.deepEqual(logs().slice(offset), [])
  } finally {
    await first.release()
  }
  const recent = await compare(p, saved.slice(0, 30))
  await history(p).getByRole('status').filter({ hasText: '전체 32건 중 1–30번째' }).waitFor()
  await shot(p, 'history-first')
  const reviewed = await revision(p)
  assert.equal(await button(history(p), '주문 취소').count(), 0)
  const late = await gate(p, '**/v1/orders?cursor=*', { mayCancel: true })
  try {
    await click(history(p), '이전 주문 보기')
    await late.captured()
    await click(history(p), '처음부터 다시 조회')
    await compare(p, saved.slice(0, 30))
  } finally {
    await late.release()
  }
  await frames(p)
  await compare(p, saved.slice(0, 30))
  await click(history(p), '이전 주문 보기')
  const earlier = await compare(p, saved.slice(30))
  await history(p).getByRole('status').filter({ hasText: '전체 32건 중 31–32번째' }).waitFor()
  assert.deepEqual([...recent, ...earlier], saved.map((o) => o.Number))
  assert.equal(new Set([...recent, ...earlier]).size, 32)
  assert.equal(await button(history(p), '이전 주문 보기').count(), 0)
  assert.equal(await revision(p), reviewed)
  await shot(p, 'history-older')
  await click(history(p), '최근 주문으로')
  await compare(p, saved.slice(0, 30))
  assert.equal(await button(history(p), '주문 취소').count(), 30)
  assert.equal(queries(logs).length, 4)

  const closing = await gate(p, '**/v1/orders', { mayCancel: true })
  try {
    await click(history(p), '전체 주문 보기')
    await closing.captured()
    await click(history(p), '닫기')
    await history(p).waitFor({ state: 'detached' })
  } finally {
    await closing.release()
  }
  await frames(p)
  assert.equal(await history(p).count(), 0)
  assert.equal(await revision(p), reviewed)
  assert.equal(queries(logs).length, 5)
  assert.equal(await id(p), instance)
  assert.equal(await p.locator('body').getAttribute('data-modules'), 'market')
  return { recent, earlier, reviewed }
}

async function retryAndRefresh({ p, saved }, reviewed, { db, origins: { seoyun } }) {
  // Lose the GET after Go served it. Only the popup fails. Retrying from
  // the first page must leave the reviewed controller and purchases alone.
  const lostGet = await gate(p, '**/v1/orders', { drop: true })
  await click(p, '내 주문')
  await click(history(p), '전체 주문 보기')
  await lostGet.captured()
  await lostGet.release()
  await history(p).getByRole('alert').filter({ hasText: '불러오지 못했습니다' }).waitFor()
  assert.equal(await history(p).locator('[data-order]').count(), 0)
  assert.equal(await revision(p), reviewed)
  assert.equal(await p.locator('main').getAttribute('aria-busy'), 'false')
  await click(history(p), '처음부터 다시 조회')
  await compare(p, saved.slice(0, 30))
  assert.equal(await revision(p), reviewed)

  // The server changed a stage between the two GETs. Show the conflict
  // without splicing two versions together or refreshing the shared view.
  await button(history(p), '이전 주문 보기').waitFor()
  await write(seoyun, 'POST', 'orders/' + saved[30].Number + '/cancel', { reference: 'cancel-second' })
  const stale = p.waitForResponse((r) => r.url().includes('/v1/orders?cursor=') && r.status() === 409)
  await click(history(p), '이전 주문 보기')
  await stale
  await history(p).getByRole('alert').filter({ hasText: '내역이 바뀌었습니다' }).waitFor()
  assert.equal(await history(p).locator('[data-order]').count(), 0)
  await click(history(p), '처음부터 다시 조회')
  await click(history(p), '이전 주문 보기')
  const changed = purchases(db, 'seoyun')
  assert.equal(changed[30].Stage, 'cancelled')
  await compare(p, changed.slice(30))
  await click(history(p), '닫기')
  return changed
}

async function otherAccount({ create, db }) {
  const other = await create('daon', 'shop', mobile)
  await click(other, '내 주문')
  await click(history(other), '전체 주문 보기')
  await button(history(other), '처음부터 다시 조회').waitFor()
  await compare(other, purchases(db, 'daon'))
  assert.equal(await button(history(other), '이전 주문 보기').count(), 0)
  await denyOnce(other, 'orders')
  const refusal = other.waitForResponse((r) => r.url().endsWith('/v1/orders') && r.status() === 401)
  await click(history(other), '처음부터 다시 조회')
  await refusal
  await revoked(other)
}

async function detachAndRevoke({ p, instance }, changed, { create, db, logs }) {
  const room = await create('seoyun', 'room', { width: 320, height: 640 })
  await room.getByRole('navigation').getByRole('link', { name: '스토어' }).click()
  await click(room, '내 주문')
  await click(history(room), '전체 주문 보기')
  await click(history(room), '이전 주문 보기')
  await compare(room, changed.slice(30))
  assert.ok(await history(room).evaluate((el) => el.scrollWidth <= el.clientWidth))
  await shot(room, 'history-mobile')
  await room.keyboard.press('Escape')
  await history(room).waitFor({ state: 'detached' })

  // Remove every renderer while a real page is pending. Restore the same
  // task and check that the late page is not replayed into a fresh popup.
  const roomInstance = await id(room)
  const detached = await gate(room, '**/v1/orders', { mayCancel: true })
  const layout = room.getByLabel('라이브 룸 화면', { exact: true })
  try {
    await click(room, '내 주문')
    await click(history(room), '전체 주문 보기')
    await detached.captured()
    await room.goBack()
    await history(room).waitFor({ state: 'detached' })
    await layout.selectOption('off')
    await room.getByText('화면 구독 0개', { exact: true }).waitFor()
  } finally {
    await detached.release()
  }
  const atDetach = queries(logs).length
  await room.goForward()
  await room.locator('main.shop').waitFor()
  await frames(room)
  assert.equal(await history(room).count(), 0)
  assert.equal(await id(room), roomInstance)
  await click(room, '내 주문')
  await compare(room, changed.slice(0, 30))
  await button(history(room), '전체 주문 보기').waitFor()
  assert.equal(queries(logs).length, atDetach)

  // A refusal in a different request discards the in-flight history and
  // clears every task in this document, even when the old GET completes.
  await click(history(room), '전체 주문 보기')
  const revokedRead = await gate(room, '**/v1/orders?cursor=*', { mayCancel: true })
  try {
    await click(history(room), '이전 주문 보기')
    await revokedRead.captured()
    await denyOnce(room, 'store')
    const lost = room.waitForResponse((r) => r.url().endsWith('/v1/store') && r.status() === 401)
    await click(p, '블루 가든 한 장 더하기')
    await amount(p, 56000)
    await lost
    await revoked(room)
  } finally {
    await revokedRead.release()
  }
  await frames(room)
  await revoked(room)
  assert.equal(await id(p), instance)
  assert.equal(db().Orders.length, 33)
  assert.equal(logs().filter((x) => x.kind === 'POST' && x.path === '/v1/orders').length, 33)
}

async function submitDuringRead({ p, instance }, { logs, db }) {
  // Submit from the popup while an earlier page is still on the wire.
  // Closing the popup cancels its GET only. Deliver it before the POST
  // receipt and check that the fresh, shared recent list wins exactly once.
  await ready(p)
  await click(p, '내 주문')
  await click(history(p), '전체 주문 보기')
  await button(history(p), '이전 주문 보기').waitFor()
  let submits = 0
  p.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/v1/orders')) submits++
  })
  // Keep routing enabled until both one-shot handlers are done. Chromium
  // can otherwise forward the held POST again when the GET handler exits.
  const keepRouting = (route) => route.fallback()
  await p.route('**/v1/orders', keepRouting)
  const old = await gate(p, '**/v1/orders?cursor=*', { mayCancel: true })
  let commit
  try {
    await click(history(p), '이전 주문 보기')
    await old.captured()
    await click(history(p), '장바구니 검토')
    const checkout = dialog(p, '주문 확인')
    await amount(checkout, 56000)
    commit = await gate(p, '**/v1/orders')
    await click(checkout, '주문 확정')
    await commit.captured()
    assert.equal(db().Orders.length, 34)
    await p.locator('main[aria-busy=true]').waitFor()
    await old.release()
    await frames(p)
    assert.equal(await p.locator('dialog.wide[open]').count(), 0)
    assert.equal(await p.locator('main').getAttribute('aria-busy'), 'true')
  } finally {
    await old.release()
    await commit?.release()
    await p.unroute('**/v1/orders', keepRouting)
  }
  await button(history(p), '전체 주문 보기').waitFor()
  await ready(p)
  const all = db().Orders
  const latest = all.at(-1)
  assert.equal(submits, 1)
  assert.equal(all.length, 34)
  assert.deepEqual([latest.Account, latest.Amount, latest.Items], ['seoyun', 56000, { blue: 2 }])
  assert.equal(logs().filter((r) => r.kind === 'POST' && r.path === '/v1/orders').length, 34)
  const visible = history(p).locator('[data-order]')
  assert.equal(await visible.count(), 30)
  assert.equal(await visible.first().getAttribute('data-order'), latest.Number)
  assert.equal(await visible.first().locator('span').textContent(), '56,000원')
  assert.equal(await id(p), instance)
  return submits
}

await suite(async (site) => {
  const shop = await ordersWhileOffline(site)
  const { recent, earlier, reviewed } = await reviewAndPage(shop, site.logs)
  const changed = await retryAndRefresh(shop, reviewed, site)
  await otherAccount(site)
  await detachAndRevoke(shop, changed, site)
  const submitted = await submitDuringRead(shop, site)
  const concurrentRoom = await queryRoom(site)
  console.error(site.name, 'recovered 30 + 2 including cancellation, one more order during a delayed GET')
  return {
    savedBeforeSubmit: site.db().Orders.length - submitted,
    customerBeforeSubmit: changed.length,
    recent: recent.length,
    earlier: earlier.length,
    olderCancelled: true,
    restoredAfterZeroReaders: true,
    duringReview: { http: 0, ws: 0 },
    submitDuringRead: submitted,
    historyReads: queries(site.logs).length,
    stale: 409,
    revoked: 3,
    concurrentRoom,
  }
}, { restart: true, faults: ['offline', 'socket', 'reset', 'history'] })
