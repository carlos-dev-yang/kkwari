// Focused integration probe. Runs from the kkwari repo after npm run build.
import assert from 'node:assert/strict'
import { setTimeout as pause } from 'node:timers/promises'
import { root } from '../../../node/paths.mjs'
import { execFileSync } from 'node:child_process'
import {
  start,
  logs,
  visible,
  identity,
  counters,
  select,
  css,
  exists,
  api,
  latency,
  activate,
} from './driver.mjs'
import { site, until } from '../support.mjs'
import { fingerprint } from '../../../scripts/client/fingerprint.mjs'
import { cases } from '../expect.mjs'
const name = process.argv[2] ?? 'chromium'
const t0 = performance.now()
const product = fingerprint(root)
const result = { name, ok: false, site: product.site, go: product.go, pages: [] }
let app, b
let stage = 'start'
const signal = (k) => {
  stage = k
}
const alive = async (p, key, expected) => {
  const state = await p.run(visible)
  assert.equal(state.runtime, 'worker')
  assert.equal(state.url, '/' + key)
  assert.ok(state.title && !state.empty && !state.overlay && state.overflow <= 1)
  assert.deepEqual(state.modules, cases[key])
  assert.deepEqual(state.compiles, cases[key])
  if (p.workers) assert.equal(p.workers(), 1)
  const own = await p.run(identity)
  assert.match(own[1], /^[a-f0-9-]{36}$/)
  if (expected) assert.deepEqual(own, expected)
  else result.pages.push({ ...state, ...(p.workers ? { workers: p.workers() } : {}) })
  return own
}
async function open(p, route, actor, selector) {
  await activate(b, p)
  await p.size(1440, 1000)
  await p.goto(app.origins[actor] + '/' + route)
  await p.wait(exists(selector), selector)
  return alive(p, route.split('?')[0])
}
async function proceed() {
  app = await site()
  b = await start(name)
  Object.assign(result, { version: b.version, launchMs: b.started, files: app.files })
  signal('room')
  const room = b.page
  const id0 = await open(room, 'room', 'seoyun', '[data-part=live] [data-metric]')
  await room.wait(exists('[data-part=shop] [data-total="0"]'), 'empty shopping cart')
  await room.wait(exists('[data-part=feed] article'), 'initial feed')
  const sc = 'select[aria-label="라이브 룸 화면"]'
  await select(room, sc, 'both')
  await room.wait(exists('[data-summary] [data-cart="0"]'), 'Vue subscribed')
  const attach = await room.run(() => document.querySelector('.room-count').textContent)
  assert.match(attach, /4개/)
  await select(room, sc, 'off')
  await room.wait(
    () =>
      document.querySelector('.room-count').textContent.includes('0개') &&
      !document.querySelector('[data-part],[data-summary]'),
    'zero observers',
  )
  signal('add')
  const shop = await b.newPage()
  const id1 = await open(shop, 'shop', 'seoyun', '.checkout')
  const off = app.logs().length
  await shop.click(css('button[aria-label="블루 가든 담기"]'))
  await shop.wait(exists('.desktop-cart [data-total="31000"]'), 'blue plus shipping')
  await until(
    () => api(app.logs().slice(off)).some(([k, path]) => k === 'GET' && path === '/v1/store'),
    'background GET',
  )
  assert.equal(app.db().Carts.seoyun.Items.blue, 1)
  assert.equal(api(app.logs().slice(off)).filter(([k]) => k === 'PUT').length, 1)
  await room.wait(() => document.querySelector('.room-count').textContent.includes('0개'), 'remains detached')
  signal('local')
  const startIO = await shop.run(counters)
  const index = app.logs().length
  const changes = app.db()
  app.signal('SIGSTOP')
  try {
    await until(
      () =>
        execFileSync('ps', ['-p', String(app.pid()), '-o', 'state='], { encoding: 'utf8' })
          .trim()
          .startsWith('T'),
      'stopped Go',
    )
    for (let i = 0; i < 3; i++) {
      await shop.click(css('.desktop-cart .checkout'))
      await shop.wait(exists('dialog[open] [data-total="31000"]'), 'review price')
      await shop.wait(exists('dialog[open] .button-row .primary:enabled'), 'confirm possible')
      await shop.click(css('dialog[open] .button-row .secondary'))
      await shop.wait(
        () =>
          !document.querySelector('dialog[open]') &&
          !!document.querySelector('.desktop-cart .checkout:enabled'),
        'review closed',
      )
    }
    assert.deepEqual(app.logs().slice(index), [])
  } finally {
    app.signal('SIGCONT')
  }
  const end = await shop.run(counters)
  const local = Object.fromEntries(Object.keys(end).map((k) => [k, end[k] - startIO[k]]))
  assert.deepEqual(local, { command: 6, http: 0, open: 0, ws: 0 })
  // Once Go is running again, verify no local actions reached its log.
  await pause(160)
  assert.deepEqual(api(app.logs().slice(index)), [])
  assert.deepEqual(app.db(), changes)
  result.local = local
  await alive(shop, 'shop', id1)
  signal('attach')
  await activate(b, room)
  const beforeMount = app.logs().length
  await room.run(() => {
    const o = new MutationObserver(() => {
      const el = document.querySelector('[data-summary] [data-cart]')
      if (el) {
        globalThis.__firstCart = el.dataset.cart
        o.disconnect()
      }
    })
    o.observe(document.body, { subtree: true, childList: true })
  })
  await select(room, sc, 'both')
  await room.wait(exists('[data-summary] [data-cart="31000"]'), 'first Vue price')
  await room.wait(exists('[data-part=shop] [data-total="31000"]'), 'first React price')
  result.firstCart = await room.run(() => Number(globalThis.__firstCart))
  assert.equal(result.firstCart, 31000)
  result.remountRequests = api(app.logs().slice(beforeMount))
  assert.deepEqual(result.remountRequests, [])
  await alive(room, 'room', id0)
  signal('purchase')
  await activate(b, shop)
  await shop.click(css('.desktop-cart .checkout'))
  await shop.wait(exists('dialog[open] .button-row .primary:enabled'), 'confirmation')
  await shop.click(css('dialog[open] .button-row .primary'))
  await shop.wait(() => document.querySelector('dialog[open]')?.innerText.includes('주문 접수'), 'commit')
  await room.wait(exists('[data-metric=revenueKrw][data-value="31000"]'), 'chart revenue')
  await room.wait(exists('[data-summary] [data-cart="0"]'), 'cart cleared')
  const db = app.db()
  assert.deepEqual([db.Orders.length, db.Orders[0].Amount, db.Available.blue], [1, 31000, 83])
  result.order = [db.Orders.length, db.Orders[0].Amount, db.Available.blue]
  signal('vote')
  const a = await b.newPage(),
    other = await b.newPage()
  const id2 = await open(a, 'shared', 'seoyun', '#equal[data-match=true]')
  const id3 = await open(other, 'shared?transport=sse', 'daon', '#equal[data-match=true]')
  const votes = app.logs().length
  await activate(b, a)
  await a.click(css('#react .details button'))
  await a.wait(() => document.querySelector('#answer').textContent === '제출 시점 1명', 'first receipt')
  await other.wait(exists('#react[data-sequence="2"]'), 'SSE observer')
  await a.click(css('#toggle'))
  await a.wait(() => document.querySelector('#counts').textContent === '구독 0개', 'detached vote')
  await select(a, '#via', 'sse')
  await a.wait(exists('body[data-transport=sse] #via:enabled'), 'WS to SSE')
  await activate(b, other)
  await other.click(css('#vue .details button'))
  await other.wait(() => document.querySelector('#answer').textContent === '제출 시점 2명', 'post receipt')
  await a.wait(exists('#wire[data-version="3"]'), 'SSE while detached')
  const firstPaint = app.logs().length
  await activate(b, a)
  await a.click(css('#toggle'))
  await a.wait(
    () =>
      document.querySelectorAll('.details p').length === 3 &&
      Array.from(document.querySelectorAll('.details p')).every(
        (el) => el.textContent === '총 2명 · 내 선택 블루 가든',
      ) &&
      !!document.querySelector('#equal[data-match=true]'),
    'all three equal',
  )
  const receipt = await a.run(() => document.querySelector('#answer').textContent)
  assert.equal(receipt, '제출 시점 1명')
  const frames = await a.run(() =>
    Array.from(document.querySelectorAll('.details progress'), (el) => el.value),
  )
  assert.deepEqual(frames, [50, 50, 0])
  assert.deepEqual(api(app.logs().slice(firstPaint)), [])
  await a.click(css('#dom .details button'))
  await a.wait(
    () =>
      document.querySelector('#answer').textContent === '제출 시점 2명' &&
      document.querySelectorAll('[data-sequence="4"]').length >= 3,
    'second confirmed',
  )
  await other.wait(exists('#vue[data-sequence="4"]'), 'peer current')
  const methods = api(app.logs().slice(votes))
    .map(([k]) => k)
    .filter((k) => k !== 'GET')
  assert.deepEqual(methods, ['WS', 'POST', 'POST'])
  const g = app.gallery()
  assert.deepEqual([g.Revision, g.Votes, g.Receipts.length], [4, { seoyun: 'sun', daon: 'coast' }, 3])
  result.vote = { methods, receipt, current: 2, frames, database: g.Revision, saved: g.Receipts.length }
  await alive(a, 'shared', id2)
  await alive(other, 'shared', id3)
  await alive(room, 'room', id0)
  assert.equal(new Set([id0, id1, id2, id3].map((e) => e[1])).size, 4)
  result.sameTasks = true
  result.console = logs(b)
  assert.deepEqual(result.console, [])
  assert.deepEqual(fingerprint(root), product)
  result.ok = true
}
try {
  await proceed()
} catch (e) {
  result.failedAt = stage
  result.error = e.message.slice(0, 400)
  if (b) result.console = logs(b)
  console.error(e)
  process.exitCode = 1
} finally {
  try {
    await b?.finish()
  } finally {
    await app?.close()
  }
  result.wallMs = latency(t0)
  console.log(JSON.stringify(result, null, 2))
}
