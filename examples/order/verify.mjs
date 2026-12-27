// This file is the test driver. The screen itself imports only the shipped SDK.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { amount, browserTest, button, click, count, shot } from '../../tests/client/support.mjs'
import { gate } from '../../tests/client/network.mjs'
import { prepare, requireBuild } from './stage.mjs'

const cwd = fileURLToPath(new URL('../../', import.meta.url))
function run(...args) {
  const out = execFileSync(process.execPath, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
  return JSON.parse(out)
}

requireBuild()
const example = 'examples/order/order.mjs'
assert.equal(run('kkwari', 'ui', '--check', example).errors, 0)
const source = readFileSync(new URL('./order.mjs', import.meta.url), 'utf8')
assert.doesNotMatch(source, /\b(?:fetch|Worker|WebSocket|XMLHttpRequest|EventSource|localStorage|sessionStorage)\b|\/v1\/|\b(?:28000|3000|31000|50000|56000)\b/)

// Observe only whether the outgoing document was cleared, never copy cart data.
async function leave(page) {
  await page.evaluate(() => addEventListener('pagehide', () => {
    const empty = [...document.querySelectorAll('dd')].every(field => !field.textContent)
    const inactive = [...document.querySelectorAll('button')].every(b => b.disabled && !b.onclick)
    sessionStorage.setItem('test-cleared', String(empty && inactive && document.querySelector('#sheet').hidden))
  }, { once: true }))
  await page.goto(new URL('/layers.svg', page.url()).href)
  assert.equal(await page.evaluate(() => sessionStorage.getItem('test-cleared')), 'true', 'clean up on pagehide')
}

const custom = { key: 'room', ready: page => page.locator('#total').filter({ hasText: /원$/ }).waitFor() }
const trial = await browserTest('chromium', async ({ create, logs, db }) => {
  const page = await create('seoyun', 'room', { width: 320, height: 568 })
  const engine = page.workers()[0]
  const total = value => page.locator('#total').and(page.getByText(value, { exact: true })).waitFor()
  await total('0원')
  assert.ok(await button(page, '금액 검토').isDisabled())
  assert.equal(await page.getByRole('link', { name: /스토어/ }).getAttribute('href'), '/shop')
  const store = await create('seoyun', 'shop')
  await click(store, '블루 가든 담기')
  await amount(store, 31000)
  await total('31,000원')
  assert.equal(await page.locator('#subtotal').textContent(), '28,000원')
  assert.equal(await page.locator('#shipping').textContent(), '3,000원')
  await shot(page, 'order-card')
  const start = logs().length
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await button(page, '검토 닫기').waitFor()
  assert.equal(await page.evaluate(() => document.activeElement.id), 'review', 'keep focus for Space to return')
  await page.keyboard.press('Space')
  await button(page, '금액 검토').waitFor()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Enter')
  await button(page, '요약 붙이기').waitFor()
  assert.ok(await page.getByRole('heading', { level: 1, name: '장바구니 요약' }).isVisible())
  assert.deepEqual(await page.locator('dd').allTextContents(), ['', '', '', ''])
  assert.ok(await page.locator('#review').evaluate(node => node.disabled && !node.onclick))
  assert.equal(await page.getByRole('button').count(), 1)
  assert.deepEqual(count(logs().slice(start)), { http: 0, ws: 0 })

  // Wait for a real store read while the only summary is detached.
  const [read] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/v1/store') && r.status() === 200),
    click(store, '블루 가든 한 장 더하기'),
  ])
  await amount(store, 56000)
  await read.finished()
  assert.equal(await page.locator('#total').textContent(), '')
  const mark = logs().length
  await page.keyboard.press('Space')
  await total('56,000원')
  assert.equal(await page.locator('#units').textContent(), '2장')
  assert.equal(await page.locator('#shipping').textContent(), '0원')
  assert.deepEqual(count(logs().slice(mark)), { http: 0, ws: 0 })
  assert.equal(page.workers()[0], engine)
  const reattached = await page.locator('#total').textContent()
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fit enlarged text')
  await page.evaluate(() => { document.documentElement.style.fontSize = '' })

  const leaving = await create('seoyun', 'room')
  assert.equal(await leaving.locator('#total').textContent(), '56,000원')
  await leave(leaving)
  await click(page, '금액 검토')
  await button(page, '검토 닫기').waitFor()
  const held = await gate(page, '**/v1/store')
  try {
    await click(store, '블루 가든 한 장 빼기')
    await amount(store, 31000)
    await held.captured()
    await page.getByText('최신 금액 확인 중').waitFor()
    await total('56,000원')
    assert.ok(await button(page, '검토 닫기').isEnabled())
  } finally {
    await held.release()
  }
  await total('31,000원')
  assert.match(await page.locator('#status').textContent(), /다시 검토/)
  assert.ok(await button(page, '금액 검토').isEnabled())

  await click(page, '금액 검토')
  await button(page, '검토 닫기').waitFor()
  await click(store, '블루 가든 한 장 빼기')
  await amount(store, 0)
  await total('0원')
  assert.deepEqual(await page.locator('dd').allTextContents(), ['0장', '0원', '0원', '0원'])
  assert.ok(await page.locator('#review').evaluate(node => node.disabled && !node.onclick))
  assert.match(await page.locator('#status').textContent(), /담아 보세요/)
  await click(store, '블루 가든 담기')
  await total('31,000원')

  // Only this tab's next read loses permission. Go decides the response.
  const sessions = () => logs().filter(e => e.path === '/v1/session').length
  const opened = sessions()
  await page.route('**/v1/store', route => route.continue({
    headers: { ...route.request().headers(), authorization: 'invalid-demo-header' },
  }), { times: 1 })
  await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/v1/store') && r.status() === 401),
    click(store, '블루 가든 한 장 더하기'),
  ])
  await amount(store, 56000)
  await page.getByRole('status').filter({ hasText: /접근 권한/ }).waitFor()
  await click(store, '블루 가든 한 장 빼기')
  await amount(store, 31000)
  assert.ok(await page.getByRole('heading', { level: 1, name: '장바구니 요약' }).isVisible())
  assert.deepEqual(await page.locator('dd').allTextContents(), ['', '', '', ''])
  assert.ok(await page.locator('button').evaluateAll(nodes => nodes.every(b => b.disabled && !b.onclick)))
  assert.equal(await page.getByRole('button').count(), 0)
  assert.equal(sessions(), opened)
  assert.equal(db().Orders?.length ?? 0, 0)
  assert.equal(logs().filter(e => e.path === '/v1/orders' && e.kind === 'POST').length, 0)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  return { reattached }
}, { prepare, custom, faults: ['history'] })
console.log('PASS  Summary · ' + trial.reattached + ' after reattachment · 0 extra requests for review/back/attach · 0 orders')
console.log('PASS  Keyboard · 320px at 200% text · review invalidated · pagehide and HTTP 401 cleared')

// Reuse the original fault injection and Go database assertions. In handoff,
// two lookup requests are for the order. Three others are for a separate post.
const { data } = run('scripts/client/verify.mjs', 'delayed', 'handoff')
for (const row of data.delayed.results) {
  assert.deepEqual(row.outgoing, { http: 0, ws: 0 })
  console.log('PASS  ' + row.name + ' delayed · KRW 31,000 locked during refresh → 56,000 · 0 orders')
}
for (const row of data.handoff.results) {
  assert.deepEqual([row.orders, row.additionalWrites, row.workerReplacements], [1, 0, 0])
  console.log('PASS  ' + row.name + ' handoff · 1 order POST · 2 order lookups · 1 saved · 0 extra writes')
}
