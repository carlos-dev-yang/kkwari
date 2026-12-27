// Only manipulate the real pages. Stop one committed response at the REST
// boundary, then change renderer while the original controller is still busy.
import { readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { launch } from '../../scripts/browser.mjs'
import { pair } from './pair.mjs'
const byName = (p, name) => p.getByRole('button', { name, exact: true })
const field = (p, k) => p.locator('[data-field="' + k + '"] :is(dd,td)')
const cell = (p, name) =>
  p
    .locator('[data-list=posts] [data-item]')
    .first()
    .locator('[data-cell="' + name + '"]')
const expected = async (p, key, value) =>
  p
    .locator('[data-field="' + key + '"]')
    .getByText(String(value), { exact: true })
    .waitFor()
const shots = process.env.KKWARI_SCREENSHOTS
async function probe(name) {
  const target = name === 'webkit' ? 'wasm' : 'native'
  const gate = Promise.withResolvers()
  const booked = Promise.withResolvers()
  const logs = [],
    issues = [],
    traffic = [],
    switches = [],
    sent = []
  let held = false
  const browser = await launch(name)
  let sites
  const ctx = await browser.newContext({ viewport: { width: 1216, height: 930 } })
  ctx.setDefaultTimeout(7000)
  try {
    sites = await pair({
      target,
      trace: (r) => {
        if (r.type === 'http') traffic.push(r.action)
      },
      intercept: async (r) => {
        if (!held && r.action === 'market.adjust' && r.status === 200) {
          held = true
          booked.resolve()
          await gate.promise
        }
      },
    })
    const db = () => JSON.parse(readFileSync(sites.file))
    async function open(kind, actor, key) {
      const p = await ctx.newPage()
      const endpoints = sites[kind]
      const log = { kind, actor, key, sockets: 0 }
      logs.push(log)
      p.on('websocket', () => log.sockets++)
      p.on('console', (m) => {
        if (['error', 'warning'].includes(m.type())) issues.push(m.text())
      })
      p.on('pageerror', (e) => issues.push(e.message))
      p.on('response', (r) => {
        if (r.status() >= 400) issues.push(r.status() + ' ' + new URL(r.url()).pathname)
      })
      p.on('request', (r) => {
        if (r.url().endsWith('/view/send')) sent.push([key, r.postDataJSON().action])
      })
      await p.goto(endpoints[actor] + '/' + key)
      await p.locator('main[data-sequence]').waitFor()
      return p
    }
    async function swap(p, dest) {
      const main = p.locator('main')
      const before = await main.getAttribute('data-revision')
      const key = new URL(p.url()).pathname.slice(1)
      const count = sent.length
      const calls = () => traffic.filter((action) => action !== 'pulse.tick').length
      const network = calls()
      await byName(p, dest).click()
      await p
        .locator('main[data-renderer="' + dest + '"] section ' + (dest === 'Vue' ? 'table' : '.records'))
        .waitFor()
      assert.equal(await main.getAttribute('data-revision'), before)
      assert.equal(
        await main.locator('section [data-revision]').first().getAttribute('data-revision'),
        before,
      )
      assert.equal(await main.locator('section [data-revision]').count(), 1)
      assert.equal(await byName(p, dest).getAttribute('aria-pressed'), 'true')
      assert.equal(sent.length, count)
      assert.equal(calls(), network)
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true)
      switches.push({ key, dest, busy: (await main.getAttribute('aria-busy')) === 'true' })
    }
    async function shot(p, label) {
      if (!shots || name !== 'chromium') return
      mkdirSync(shots, { recursive: true })
      await p.evaluate(() => window.scrollTo(0, 0))
      await p.screenshot({ path: join(shots, 'swap-' + label + '.png') })
    }
    const [shop, live, feed, peer, standard, reader] = await Promise.all([
      open('alternate', 'seoyun', 'shop'),
      open('alternate', 'seoyeon', 'live'),
      open('alternate', 'daon', 'feed'),
      open('original', 'daon', 'shop'),
      open('original', 'seoyeon', 'live'),
      open('original', 'seoyun', 'feed'),
    ])
    assert.equal(await shop.locator('header b').innerText(), '한서윤')
    assert.equal(await shop.locator('[data-command="market.order"]').count(), 0)
    const initial = await shop.locator('main').getAttribute('data-revision')
    await byName(shop, '블루 가든 담기').click()
    await Promise.race([
      booked.promise,
      new Promise((_, reject) =>
        AbortSignal.timeout(6000).addEventListener('abort', () => reject(Error('no actual cart write'))),
      ),
    ])
    assert.equal(db().Carts.seoyun.Items.blue, 1)
    // The POST and the busy frame use independent transports. Go can commit
    // before the browser sees that frame. Hold both edges, then compare.
    await shop.locator('main[data-engine-busy="true"] section [data-revision]').waitFor()
    const busy = await shop.locator('main').getAttribute('data-revision')
    assert.notEqual(busy, initial)
    assert.equal(await field(shop, 'totalKrw').innerText(), '0원')
    await swap(shop, 'React')
    assert.equal(await field(shop, 'totalKrw').innerText(), '0원')
    assert.equal(await shop.locator('main').getAttribute('aria-busy'), 'true')
    assert.equal(await shop.locator('[data-command]:enabled').count(), 0)
    gate.resolve()
    await expected(shop, 'totalKrw', '31,000원')
    assert.notEqual(await shop.locator('main').getAttribute('data-revision'), busy)
    await byName(shop, '오후의 온도 담기').click()
    await expected(shop, 'totalKrw', '52,000원')
    await byName(shop, '주문 검토').click()
    await byName(shop, '주문 확정').waitFor()
    for (let i = 0; i < 5; i++) {
      await swap(shop, 'Vue')
      await expected(shop, 'totalKrw', '52,000원')
      await swap(shop, 'React')
      await expected(shop, 'reviewing', 'true')
    }
    await shot(shop, 'react')
    await swap(shop, 'Vue')
    await expected(shop, 'totalKrw', '52,000원')
    await shot(shop, 'vue')
    await byName(shop, '주문 확정').click()
    await expected(shop, 'totalKrw', '0원')
    assert.equal(await shop.locator('[data-command="market.order"]').count(), 0)
    await expected(live, 'orderCount', 1)
    await standard.locator('[data-metric="revenueKrw"][data-value="52000"]').waitFor()
    assert.deepEqual(
      db().Orders.map((o) => o.Amount),
      [52000],
    )
    assert.equal(db().Available.blue, 83)
    assert.equal(db().Available.sun, 71)
    await peer.locator('main[data-sequence="' + db().Version + '"]').waitFor()
    assert.equal(await peer.locator('aside dd[data-total]').getAttribute('data-total'), '0')
    await byName(live, '일시정지').click()
    await expected(live, 'paused', 'true')
    await swap(shop, 'React')
    await shop.locator('[data-command="market.cancel"]').click()
    await standard.locator('[data-metric="revenueKrw"][data-value="0"]').waitFor()
    assert.equal(await field(live, 'orderCount').innerText(), '1')
    await swap(live, 'React')
    await byName(live, '실시간 재개').click()
    await expected(live, 'orderCount', '0')
    await expected(live, 'paused', 'false')
    assert.deepEqual([db().Orders[0].Stage, db().Available.blue, db().Available.sun], ['cancelled', 84, 72])
    await byName(feed, '예시 글 게시').click()
    const post = reader.locator('article[data-post]').filter({ hasText: '블루 가든을 골랐어요.' })
    await byName(post, '좋아요 0').click()
    await byName(post, '좋아요 1').waitFor()
    await feed.locator('main[data-sequence="' + db().Version + '"]').waitFor()
    await feed.setViewportSize({ width: 390, height: 844 })
    for (const renderer of ['React', 'Vue']) {
      await swap(feed, renderer)
      await byName(feed, renderer === 'React' ? '인기순' : '최신순').click()
      await expected(feed, 'popular', renderer === 'React' ? 'true' : 'false')
      await feed.locator('details[data-list=posts] summary').click()
      await cell(feed, 'likes').waitFor()
      for (const [k, v] of Object.entries({
        likes: '1',
        canDelete: 'true',
        liked: 'false',
        body: '블루 가든을 골랐어요.',
      })) {
        assert.equal(await cell(feed, k).innerText(), v)
      }
      assert.equal(await feed.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true)
      await shot(feed, renderer.toLowerCase() + '-mobile')
    }
    await standard.locator('[data-metric="actionCount"][data-value="2"]').waitFor()
    assert.deepEqual(
      sent.map((r) => r[1]),
      [
        'market.adjust',
        'market.adjust',
        'market.review',
        'market.order',
        'pulse.pause',
        'market.cancel',
        'pulse.resume',
        'social.publish',
        'social.like',
        'social.sort',
        'social.sort',
      ],
    )
    assert.equal(switches.length, 16)
    assert.deepEqual(
      switches.filter((s) => s.busy).map((s) => s.key),
      ['shop'],
    )
    assert.equal(logs.length, 6)
    for (const l of logs) assert.equal(l.sockets, 1)
    assert.equal(traffic.filter((x) => x === 'market.adjust').length, 2)
    const saved = db()
    const writes = Object.keys(saved.Operations).length
    assert.deepEqual([writes, saved.Orders.length, saved.Posts.length], [6, 1, 4])
    assert.deepEqual(issues, [])
    return {
      name,
      version: browser.version(),
      target,
      switches,
      logs,
      sent,
      writes,
      orderKrw: saved.Orders[0].Amount,
      afterCancelKrw: 0,
      stock: [saved.Available.blue, saved.Available.sun],
      posts: saved.Posts.length,
      issues,
    }
  } finally {
    gate.resolve()
    await browser.close()
    await sites?.close()
  }
}
const hash = createHash('sha256')
for (const path of ['alternate.css', 'alternate.jsx', 'pair.mjs', 'serve.mjs', 'check.mjs'])
  hash.update(path).update(readFileSync(new URL(path, import.meta.url)))
const results = []
for (const name of (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')) {
  console.error('Switching during a Go write', name)
  results.push(await probe(name))
}
console.log(JSON.stringify({ ok: true, source: hash.digest('hex'), results }, null, 2))
