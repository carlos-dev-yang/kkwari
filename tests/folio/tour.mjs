// A narrated real multi-user session on a disposable service. The browser,
// storage and HTTP event stream each have to agree with the stated outcome.
// CLI interactive mode never touches the working store of example:live.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createInterface } from 'node:readline/promises'
import { compile } from '../../scripts/compile.mjs'
import { launch } from '../../scripts/browser.mjs'
import { stream } from './wire.mjs'

const interactive = process.argv.includes('--interactive')
const slow = interactive || process.argv.includes('--elapsed')
const shots = process.env.KKWARI_SCREENSHOTS
if (interactive || process.argv.includes('--dev')) compile()
const { startFolio } = await import('../../server/folio/site.mjs')
const dir = mkdtempSync(join(tmpdir(), 'folio-tour-'))
const file = join(dir, 'tour.json')
const trace = []
const app = await startFolio({ base: interactive ? 4320 : 0, file, trace: (e) => trace.push(e) })
const clients = []
const host = app.urls.seoyun
const stats = { steps: [], changes: 0 }
const life = new AbortController()
const stop = () => life.abort()
for (const event of ['SIGINT', 'SIGTERM']) process.once(event, stop)
async function client(screen, actor = 'seoyun') {
  const c = await stream(app.urls[actor], screen)
  clients.push(c)
  return c
}
const write = async (c, action, input = {}) => {
  const v = await c.send(action, input)
  assert.equal(v.code, undefined, action + ' ' + v.code)
  return v.rows[0]
}
async function step(description, seconds) {
  stats.steps.push(description)
  console.error(String(stats.steps.length).padStart(2, '0'), description)
  if (slow) await delay(seconds * 1000, null, { signal: life.signal })
}
let browser, report, shop, feed, terminal, observers
const issues = []
async function observe(screen) {
  const page = await browser.newPage({ viewport: { width: 1536, height: 1024 } })
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => issues.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') issues.push(m.text())
  })
  await page.goto(host + '/' + screen)
  await page.locator('main[data-sequence]').waitFor()
  return page
}
async function chart(k, v) {
  if (report) await report.locator('[data-metric="' + k + '"][data-value="' + v + '"]').waitFor()
}
async function capture(page, name) {
  if (!page || !shots || !slow) return
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: join(shots, 'tour-' + name + '-1536.png') })
}
try {
  if (interactive) {
    console.error(
      '독립 시연용 임시 저장소입니다. 아래 세 탭을 열어 두고 시연 중에는 값이 바뀌는 모습을 지켜보세요.',
    )
    for (const path of ['shop', 'live', 'feed']) console.error(host + '/' + path)
    terminal = createInterface({ input: process.stdin, output: process.stderr })
    terminal.on('SIGINT', stop)
    await terminal.question('준비되면 Enter를 누르세요. 약 50초 동안 세 계정이 로컬 API를 사용합니다.\n', {
      signal: life.signal,
    })
  } else {
    browser = await launch('chromium')
    ;[shop, report, feed] = await Promise.all(['shop', 'live', 'feed'].map(observe))
    if (slow) {
      const { watchTour } = await import('./watch-tour.mjs')
      observers = await watchTour(app.urls)
    }
  }
  const a = await client('shop')
  const author = await client('feed')
  const reader = await client('feed', 'daon')
  const line = async (c, sku, direction = 'add') => write(c, 'market.adjust', { sku, direction })
  const buy = async (c, amount) => {
    assert.equal((await write(c, 'market.review')).totalKrw, amount)
    const order = (await write(c, 'market.order')).orders[0]
    assert.equal(order.amountKrw, amount)
    return order.orderNumber
  }
  await step('한서윤이 블루 가든 한 장을 담습니다.', 2)
  assert.equal((await line(a, 'blue')).totalKrw, 31000)
  await step('한 장 더 담아 배송비가 사라집니다.', 3)
  assert.equal((await line(a, 'blue')).totalKrw, 56000)
  await step('한 장을 빼고 오후의 온도를 담습니다.', 3)
  await line(a, 'blue', 'less')
  assert.equal((await line(a, 'sun')).totalKrw, 52000)
  if (shop) await shop.locator('aside [data-total="52000"]').waitFor()
  await capture(shop, 'shop')
  await step('두 작품을 52,000원에 주문합니다.', 4)
  await buy(a, 52000)
  await chart('revenueKrw', 52000)
  if (shop) await shop.locator('aside [data-total="0"]').waitFor()
  const body = '블루 가든과 오후의 온도, 두 작품을 함께 골랐어요.'
  await step('첫 주문자가 작품을 첨부한 글을 올립니다.', 4)
  const postId = (await write(author, 'social.publish', { sku: 'blue', body })).subject
  await reader.until((v) => v.rows[0].posts[0].postId === postId)
  if (feed) await feed.getByText(body, { exact: true }).waitFor()
  await step('이다온이 좋아요를 누르고 댓글을 남깁니다.', 3)
  await write(reader, 'social.like', { postId })
  await write(reader, 'social.comment', { postId, body: '파랑과 주황이 나란히 있으면 정말 예쁘겠어요.' })
  await author.until((v) => v.rows[0].posts[0].replyCount === 1)
  if (feed) {
    const post = feed.locator('article').filter({ hasText: body })
    await post.getByRole('button', { name: '댓글 1' }).click()
    await post.getByText('파랑과 주황이 나란히 있으면 정말 예쁘겠어요.').waitFor()
    await capture(feed, 'feed')
  }
  await step('두 번째 주문자는 여름의 해안 한 장을 고릅니다.', 4)
  const b = await client('shop', 'daon')
  await line(b, 'coast')
  await step('배송비를 포함한 35,000원 주문이 추가됩니다.', 3)
  await buy(b, 35000)
  await chart('revenueKrw', 87000)
  await step('김서연이 순환의 마지막 한 장을 담습니다.', 5)
  const c = await client('shop', 'seoyeon')
  await line(c, 'ink')
  await step('주문을 확정해 순환이 일시 품절됩니다.', 3)
  const third = await buy(c, 29000)
  await chart('revenueKrw', 116000)
  if (shop) await shop.locator('[data-sku=ink] button.add:disabled').waitFor()
  await step('방금 주문을 취소해 재고 한 장을 되돌립니다.', 5)
  await write(c, 'market.cancel', { orderNumber: third })
  await chart('revenueKrw', 87000)
  if (shop) await shop.locator('[data-sku=ink] button.add:enabled').waitFor()
  await step('이다온이 두 번째 작품을 소개합니다.', 4)
  const nextId = (
    await write(reader, 'social.publish', {
      sku: 'coast',
      body: '저는 밝은 바다를 골랐습니다. 창가에 두려고요.',
    })
  ).subject
  await author.until((v) => v.rows[0].posts[0].postId === nextId)
  await step('한서윤의 댓글과 반응을 합쳐 검산합니다.', 5)
  await write(author, 'social.comment', { postId: nextId, body: '햇살이 들어오면 더 멋지겠네요.' })
  await write(author, 'social.like', { postId: nextId })
  await chart('actionCount', 6)
  await chart('orderCount', 2)
  await capture(report, 'live')
  const seen = (await client('live')).read().rows[0]
  assert.deepEqual([seen.orderCount, seen.revenueKrw, seen.actionCount], [2, 87000, 6])
  const db = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual(
    [db.Available.blue, db.Available.sun, db.Available.coast, db.Available.ink],
    [83, 71, 47, 1],
  )
  assert.equal(db.Orders.length, 3)
  assert.equal(db.Orders.filter((o) => o.Stage === 'cancelled').length, 1)
  assert.equal(trace.filter((e) => e.type === 'http' && e.action === 'market.order').length, 3)
  if (observers) stats.observers = await observers.finish()
  assert.deepEqual(issues, [])
  stats.changes = Object.keys(db.Operations).length
  assert.equal(stats.changes, 16)
  stats.commits = trace
    .filter((e) => e.type === 'http' && e.method !== 'GET' && e.status === 200)
    .map(({ sequence, actor, action }) => ({ sequence, actor, action }))
  assert.deepEqual(
    stats.commits.map((e) => e.sequence),
    Array.from({ length: 16 }, (_, i) => i + 2),
  )
  assert.deepEqual(
    stats.commits.filter((e) => e.action === 'market.order').map((e) => e.actor),
    ['seoyun', 'daon', 'seoyeon'],
  )
  console.log(
    JSON.stringify({
      ok: true,
      ...stats,
      activeOrders: 2,
      cancelled: 1,
      revenueKrw: 87000,
      interactions: 6,
      clientErrors: issues,
    }),
  )
  if (interactive) {
    console.error(
      '검산 완료 · 주문 3건 중 취소 1건 · 합계 87,000원 · 피드 활동 6건. 라이브에서 5분 구간을 선택해 확인하세요.',
    )
    await terminal.question('Enter를 누르면 시연 서버를 닫고 임시 데이터를 지웁니다.\n', {
      signal: life.signal,
    })
  }
} catch (e) {
  if (!interactive || !life.signal.aborted) throw e
} finally {
  terminal?.close()
  await observers?.close()
  await browser?.close()
  clients.forEach((c) => c.close())
  await app.close()
  rmSync(dir, { recursive: true, force: true })
}
