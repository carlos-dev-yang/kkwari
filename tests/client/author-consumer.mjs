// External UI. Use only editable assets in a disposable archive.
// A separate customer tab drives the real Go store. No mocked SDK or prices.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { root } from '../../node/paths.mjs'
import { amount, button, click, dialog, suite, until } from './support.mjs'
import { gate } from './network.mjs'

const empty = '장바구니 0원 · 매출 0원'
const one = '장바구니 31,000원 · 매출 0원'
const two = '장바구니 56,000원 · 매출 0원'
const paid = '장바구니 0원 · 매출 56,000원'
// Extra probes for a kit built with the corresponding compatibility fix.
// Pass AbortSignal.any or Promise.withResolvers to test each independently.
const absent = process.argv.slice(2)
for (const api of absent) assert.ok(['AbortSignal.any', 'Promise.withResolvers'].includes(api), api)
const shown = (page, text) => page.getByText(text, { exact: true }).waitFor()
const settle = (page) => page.evaluate(() => new Promise((resolve) =>
  requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))))

async function revoke(page, path, trigger) {
  await page.route('**' + path, (r) => r.continue({
    headers: { ...r.request().headers(), authorization: 'invalid-demo-header' },
  }), { times: 1 })
  await Promise.all([
    page.waitForResponse((r) => r.url().endsWith(path) && r.status() === 401),
    trigger(),
  ])
  await until(() => page.workers().length === 0, 'released revoked room')
  assert.equal(await page.locator('button,output').count(), 0)
}

// A second consumer exercises the generated code unedited. No imports
// from the repository or test instruments go into the browser.
function combined() {
  const { example } = JSON.parse(execFileSync(process.execPath, ['kkwari', 'ui', '--compose',
    'shop.totalKrw', 'live.revenueKrw', 'shop.market.review', 'shop.market.history'], { cwd: root }))
  return example + `
const cart = document.createElement('output')
const sales = document.createElement('output')
const result = document.createElement('output')
const orders = document.createElement('output')
const review = document.createElement('button')
const more = document.createElement('button')
const close = document.createElement('button')
review.textContent = '검토'
more.textContent = '조회'
close.textContent = '분리'
document.body.replaceChildren(cart, sales, review, result, more, orders, close)
const offCart = shop_totalKrw.attach(cart)
const offSales = live_revenueKrw.attach(sales)
const offReview = shop_market_review.attach(review, answer => {
  answer.then(r => { result.value = r.code ?? '확인' }, () => { result.value = '거부' })
})
const ordersView = shop_market_history.attach(page => {
  orders.value = page ? page.remaining + '건 ' + page.entries[0]?.amountKrw : ''
}, () => { orders.value = '조회 실패' })
more.onclick = async () => {
  more.disabled = true
  await ordersView.show()
  more.disabled = false
}
close.onclick = () => {
  offCart()
  offSales()
  offReview()
  ordersView.detach()
}`
}

async function parts({ create, logs }) {
  const page = await create('seoyun', 'room?parts')
  await shown(page, '56000')
  // Optional helpers on newer browsers must not become prerequisites for
  // a generated example. This changes only the disposable consumer tab.
  if (absent.length) await page.evaluate((apis) => {
    for (const api of apis) {
      const [target, key] = api.split('.')
      Object.defineProperty(globalThis[target], key, { configurable: true, value: undefined })
    }
  }, absent)
  const mark = logs().length
  await click(page, '검토')
  await shown(page, '확인')
  assert.equal(await button(page, '검토').isDisabled(), true)
  const late = await gate(page, '**/v1/orders', { mayCancel: true })
  try {
    await click(page, '조회')
    if (absent.length) await until(async () => {
      assert.notEqual(await page.locator('output').last().textContent(), '조회 실패',
        'the deployed SDK failed to query without ' + absent.join(', '))
      return logs().slice(mark).some((r) => r.path === '/v1/orders')
    }, 'first query with missing browser helpers')
    await late.captured()
    await click(page, '분리')
    // The consumer must finish cancelling before the server reply arrives.
    await until(() => button(page, '조회').isEnabled(), 'cancelled history')
  } finally {
    await late.release()
  }
  await settle(page)
  assert.deepEqual(await page.locator('output').allTextContents(), ['', '', '확인', ''])
  assert.equal(await button(page, '검토').evaluate((b) => b.disabled && b.onclick === null), true)
  await click(page, '조회')
  await shown(page, '1건 56000')
  for (const api of absent) assert.equal(await page.evaluate((name) => {
    const [target, key] = name.split('.')
    return typeof globalThis[target][key]
  }, api), 'undefined')
  assert.deepEqual(logs().slice(mark).filter((r) => r.path === '/v1/orders').map((r) => r.kind), ['GET', 'GET'])
  await revoke(page, '/v1/orders', () => click(page, '조회'))
}

async function exercise({ create, logs, db }) {
  const panel = await create('seoyun', 'room')
  const worker = panel.workers()[0]
  const peer = await create('seoyun', 'shop')
  const output = panel.locator('output')
  const outbound = (mark) => logs().slice(mark).filter((r) => r.kind === 'WS' || r.path.startsWith('/v1/'))
  await click(peer, '블루 가든 담기')
  await amount(peer, 31000)
  await shown(panel, one)

  const off = logs().length
  await click(panel, '요약 떼기')
  await settle(panel)
  assert.equal(await output.textContent(), '')
  assert.deepEqual(outbound(off), [])
  // Lose a real background response. The app retries while no UI is
  // watching. Count both reads separately from the cost of attaching.
  const retry = await gate(panel, '**/v1/store')
  const lost = await gate(panel, '**/v1/store', { drop: true })
  const mark = logs().length
  try {
    await click(peer, '블루 가든 한 장 더하기')
    await amount(peer, 56000)
    await lost.captured()
    await retry.captured()
    assert.equal(await output.textContent(), '')
    const [delivered] = await Promise.all([
      panel.waitForResponse((r) => r.url().endsWith('/v1/store') && r.status() === 200),
      retry.release(),
    ])
    await delivered.finished()
    await settle(panel)
  } finally {
    await lost.release()
    await retry.release()
  }
  const background = outbound(mark).filter((r) => r.path === '/v1/store').length
  assert.equal(background, 2)
  assert.equal(await output.textContent(), '')
  const on = logs().length
  // Read in the same event turn, before another worker reply can arrive.
  const first = await button(panel, '요약 붙이기').evaluate((toggle) => {
    toggle.click()
    return document.querySelector('output').value
  })
  assert.equal(first, two)
  for (let i = 0; i < 3; i++) {
    await click(panel, '요약 떼기')
    assert.equal(await output.textContent(), '')
    await click(panel, '요약 붙이기')
    await shown(panel, two)
  }
  await settle(panel)
  const extra = outbound(on)
  assert.deepEqual(extra, [])
  assert.equal(panel.workers()[0], worker)

  await click(peer, '주문하기')
  await click(dialog(peer, '주문 확인'), '주문 확정')
  await shown(panel, paid)
  assert.deepEqual(db().Orders.map((o) => [o.Account, o.Amount]), [['seoyun', 56000]])
  assert.equal(logs().filter((r) => r.kind === 'POST' && r.path === '/v1/orders').length, 1)
  await click(dialog(peer, '내 주문'), '닫기')
  await revoke(panel, '/v1/store', () => click(peer, '블루 가든 담기'))
  await shown(panel, '연결이 종료되었습니다.')
  await amount(peer, 31000)
  assert.equal(logs().filter((r) => r.path === '/v1/session').length, 2)
  await parts({ create, logs })
  return { first, background, reattachRequests: extra.length, saved: db().Orders.length, revoked: true, parts: true }
}

const folder = mkdtempSync(join(tmpdir(), 'kkwari-author-'))
try {
  const assets = join(folder, 'kkwari')
  const archive = join(folder, 'client.tar.gz')
  execFileSync(process.execPath, ['scripts/client/kit.mjs', archive], { cwd: root })
  execFileSync('tar', ['-xzf', archive, '-C', folder])
  const sample = readFileSync(new URL('author-panel.mjs', import.meta.url), 'utf8')
  assert.doesNotMatch(sample, /\b(fetch|WebSocket|EventSource|Worker|localStorage|sessionStorage|indexedDB|send|mutate|query)\b|\/v1\/|\d{4,}/)
  assert.equal(sample.match(/\bstartKkwari\(/g)?.length, 1)
  const site = join(assets, 'site')
  const files = join(site, 'files.json')
  writeFileSync(join(site, 'assets/panel.mjs'), sample)
  writeFileSync(join(site, 'assets/parts.mjs'), combined())
  writeFileSync(join(site, 'assets/order.mjs'),
    "if (location.search === '?parts') await import('./parts.mjs')\nelse await import('./panel.mjs')\n")
  writeFileSync(files, JSON.stringify([...JSON.parse(readFileSync(files)), 'assets/panel.mjs', 'assets/parts.mjs'].sort()))
  execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '-p', '.'], { cwd: assets })
  await suite(exercise, {
    assets, custom: { key: 'room', ready: (p) => shown(p, p.url().endsWith('?parts') ? '31000' : empty) },
    faults: ['reset', 'history'],
  })
} finally {
  rmSync(folder, { recursive: true, force: true })
}
