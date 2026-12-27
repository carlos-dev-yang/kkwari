// One document, a single composition, three tasks and controlled UI turnover.
import assert from 'node:assert/strict'
import { suite, click, button, input, amount, metric, dialog, until, shot } from './support.mjs'

const nav = (p, title) =>
  p.getByRole('navigation', { name: '주요 메뉴' }).getByRole('link', { name: title, exact: true }).click()
const attach = (p, value) => p.getByLabel('라이브 룸 화면', { exact: true }).selectOption(value)
const readers = (p, n) => p.getByText('화면 구독 ' + n + '개', { exact: true }).waitFor()
const phase = (p) =>
  p.evaluate(() => ({
    tab: document.body.dataset.engine,
    modules: performance
      .getEntriesByType('mark')
      .filter((m) => m.name.startsWith('kkwari.instance.'))
      .map((m) => m.detail.id)
      .sort(),
    time: performance.timeOrigin,
  }))
const posted = '모든 화면을 분리해도 이 글이 보입니다'
await suite(async ({ create, logs, db, name }) => {
  const room = await create('seoyun', 'room')
  const fingerprint = await phase(room)
  const first = logs().length
  await click(room, '일시정지')
  await button(room, '실시간 재개').waitFor()
  await nav(room, '라이브')
  await room.locator('main.live').waitFor()
  assert.deepEqual(await phase(room), fingerprint, 'switching business views replaced the app')
  await button(room, '실시간 재개').waitFor()
  await nav(room, '피드')
  await click(room, '인기순')
  await nav(room, '스토어')
  await room.locator('main.shop').waitFor()
  await room.goBack()
  await until(
    async () => (await button(room, '인기순').getAttribute('aria-pressed')) === 'true',
    'retained sort',
  )
  await click(room, '최신순')
  await until(
    async () => (await button(room, '최신순').getAttribute('aria-pressed')) === 'true',
    'sorted by time',
  )
  await room.goForward()
  await room.locator('main.shop').waitFor()
  await nav(room, '라이브 룸')
  await readers(room, 3)
  await attach(room, 'both')
  await readers(room, 4)
  await room.locator('[data-summary] [data-cart="0"]').waitFor()
  await attach(room, 'off')
  await readers(room, 0)
  assert.equal(await room.locator('[data-part],[data-summary],[data-revision]').count(), 0)
  assert.deepEqual(
    logs()
      .slice(first)
      .filter((x) => x.path.startsWith('/v1/')),
    [],
  )
  const [shop, feed] = await Promise.all([create('seoyun', 'shop'), create('daon', 'feed')])
  const mark = logs().length
  await click(shop, '블루 가든 담기')
  await amount(shop, 31000)
  await input(feed, '게시글 내용').fill(posted)
  await click(feed, '게시하기')
  await feed.locator('article').filter({ hasText: posted }).waitFor()
  await until(
    () =>
      ['/v1/store', '/v1/feed'].every((k) =>
        logs()
          .slice(mark)
          .some((x) => x.path === k && x.actor === 'seoyun'),
      ),
    'background reads without views',
  )
  await readers(room, 0)
  await shot(room, 'panels-off')
  const at = logs().length
  await room.evaluate(() => {
    const records = []
    const observer = new MutationObserver(() => {
      const summary = document.querySelector('[data-summary] [data-cart]')
      if (!summary) return
      records.push([summary.dataset.cart, document.querySelector('[data-excerpt]')?.textContent])
      observer.disconnect()
    })
    observer.observe(document.body, { childList: true, subtree: true })
    globalThis.firstSummary = records
  })
  await attach(room, 'summary')
  await readers(room, 1)
  await room.locator('[data-summary] [data-cart="31000"]').waitFor()
  assert.deepEqual(await room.evaluate(() => globalThis.firstSummary), [['31000', posted]])
  await attach(room, 'both')
  await readers(room, 4)
  await amount(room, 31000)
  await room.locator('article').filter({ hasText: posted }).waitFor()
  await metric(room, 'actionCount', 0)
  await shot(room, 'panels-both')
  await click(room.locator('[data-summary]'), '집계 재개')
  await metric(room, 'actionCount', 1)
  await button(room, '일시정지').waitFor()
  await attach(room, 'main')
  await readers(room, 3)
  await room.getByRole('link', { name: /장바구니 1장/ }).click()
  await click(room, '주문하기')
  await amount(dialog(room, '주문 확인'), 31000)
  await click(room, '수량 수정')
  await dialog(room, '주문 확인').waitFor({ state: 'detached' })
  await click(room, '주문하기')
  await amount(dialog(room, '주문 확인'), 31000)
  assert.deepEqual(
    logs()
      .slice(at)
      .filter((x) => x.path.startsWith('/v1/')),
    [],
  )
  await click(room, '주문 확정')
  await dialog(room, '내 주문').getByText('주문 접수', { exact: true }).waitFor()
  await click(dialog(room, '내 주문'), '닫기')
  await nav(room, '라이브 룸')
  await metric(room, 'revenueKrw', 31000)
  assert.equal(db().Orders.length, 1)
  assert.equal(db().Orders[0].Amount, 31000)
  assert.deepEqual(await phase(room), fingerprint)
  const c = logs().filter((x) => x.kind === 'GET' && /\/(socket|stream)$/.test(x.path))
  assert.equal(c.length, 4, 'room 2 + second shop 1 + other feed 1')
  assert.equal(logs().filter((x) => x.path === '/v1/session').length, 3)
  console.error(name, 'one document across panels, mixed observers and retained local clock')
  return {
    tasks: fingerprint.modules,
    workers: 1,
    observerSequence: [3, 4, 0, 1, 4, 3],
    additionalLinks: 0,
    remountIO: 0,
    firstCart: 31000,
    amount: 31000,
  }
})
