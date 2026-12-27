// Three independent browsers and unmodified data on both edges. Test instrumentation
// fixes request timing so all three contenders arrive at Go with prepared offers.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { launch } from '../../scripts/browser.mjs'
import { startFolio } from '../../server/folio/site.mjs'
import { buildGo } from '../../server/folio/go.mjs'
import { frameAudit } from './frame-audit.mjs'
const bin = buildGo()
const names = (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')
const actors = ['seoyun', 'daon', 'seoyeon']
const viewport = { width: 1430, height: 940 }
async function compete(target, delayed) {
  const users = [],
    errors = [],
    calls = []
  const audit = frameAudit()
  const dir = mkdtempSync(join(tmpdir(), 'folio-race-')),
    file = join(dir, 'store.json')
  const app = await startFolio({
    bin,
    file,
    target,
    intercept: (r) => audit.response(r),
    trace: (r) => {
      if (r.type === 'http') calls.push(r)
    },
  })
  const db = () => JSON.parse(readFileSync(file, 'utf8'))
  const button = (p, name) => p.getByRole('button', { name, exact: true })
  const dialog = (p, name) => p.getByRole('dialog', { name, exact: true })
  const metric = (p, k, v) => p.locator('[data-metric="' + k + '"][data-value="' + v + '"]').waitFor()
  const amount = (p, due) => p.locator('aside dd[data-total="' + due + '"]').waitFor()
  const effects = (a) => calls.filter((c) => c.action === a)
  const real = globalThis.fetch
  const gate = Promise.withResolvers()
  let queued = 0
  const releaseAck = Promise.withResolvers()
  const waiting = new Set()
  const allHeld = Promise.withResolvers()
  globalThis.fetch = async function (...args) {
    if (args[0] === app.api.url + '/v1/orders' && args[1]?.method === 'POST') {
      if (++queued === 3) gate.resolve()
      const timeout = AbortSignal.timeout(3200)
      await Promise.race([
        gate.promise,
        new Promise((_, reject) =>
          timeout.addEventListener('abort', () => reject(Error('only ' + queued + ' orders at barrier'))),
        ),
      ])
    }
    return real(...args)
  }
  const all = (fn) => Promise.all(users.map(fn))
  const result = { target, delayed }
  try {
    for (let i = 0; i < 3; i++) {
      const name = names[i % names.length]
      const browser = await launch(name)
      const actor = actors[i]
      const p = await browser.newPage({ viewport }),
        live = await browser.newPage({ viewport })
      const u = { actor, name, p, live, browser }
      users.push(u)
      for (const [page, key] of [
        [p, 'shop'],
        [live, 'live'],
      ]) {
        page.setDefaultTimeout(8500)
        page.on('pageerror', (e) => errors.push(e.message))
        page.on('console', (m) => {
          if (['error', 'warning'].includes(m.type())) errors.push(m.text())
        })
        if (key === 'shop' && delayed) {
          // Keep the real HTTP response unread. The separate subscription stays
          // live and must show the new stock before this promise is released.
          await page.exposeFunction('waitForStock', () => {
            waiting.add(actor)
            if (waiting.size === users.length) allHeld.resolve()
            return releaseAck.promise
          })
          await page.addInitScript(() => {
            const original = window.fetch
            window.fetch = async function (...args) {
              const r = await original(...args)
              if (
                String(args[0]).endsWith('/view/send') &&
                JSON.parse(args[1].body).action === 'market.order'
              ) {
                await window.waitForStock()
              }
              return r
            }
          })
        }
        await page.goto(app.urls[actor] + '/' + key)
        await page.locator('main[data-sequence]').waitFor()
        await audit.attach(page, key, actor)
      }
    }
    await all(async ({ p, live }) => {
      await metric(live, 'orderCount', 0)
      await button(p, '블루 가든 담기').click()
      await amount(p, 31000)
      await button(p, '순환 담기').click()
      await amount(p, 54000)
      await button(p, '주문하기').click()
      await dialog(p, '주문 확인').waitFor()
    })
    await all(({ p }) => button(p, '주문 확정').click())
    await all(({ live }) => metric(live, 'revenueKrw', 54000))
    if (delayed) {
      await all(({ p }) => p.locator('main[data-sequence="' + db().Version + '"][aria-busy=true]').waitFor())
      const timeout = AbortSignal.timeout(4500)
      await Promise.race([
        allHeld.promise,
        new Promise((_, reject) =>
          timeout.addEventListener('abort', () => reject(Error('missing browser acknowledgement'))),
        ),
      ])
      assert.equal(waiting.size, 3)
      releaseAck.resolve()
    }
    await all(({ p }) => p.locator('main[aria-busy=false]').waitFor())
    const responses = effects('market.order')
    assert.deepEqual(responses.map((c) => c.status).sort(), [200, 409, 409])
    assert.equal(db().Orders.length, 1)
    assert.deepEqual([db().Available.ink, db().Available.blue], [0, 83])
    const winner = users.find((u) => u.actor === db().Orders[0].Account)
    assert.ok(winner)
    assert.equal(winner.actor, responses.find((c) => c.status === 200).actor)
    await all(({ p, live }) =>
      Promise.all([
        p.locator('main[data-sequence="' + db().Version + '"]').waitFor(),
        metric(live, 'orderCount', 1),
      ]),
    )
    result.orderReadouts = await all(async ({ actor, name, p, live }) => ({
      name,
      actor,
      status: responses.find((c) => c.actor === actor).status,
      cart: await p.locator('aside dd[data-total]').innerText(),
      historyDialog: await dialog(p, '내 주문').isVisible(),
      warning: await p.locator('aside .warning').allInnerTexts(),
      accepted: await p.locator('li[data-order]').count(),
      revenue: await live.locator('[data-metric="revenueKrw"]').getAttribute('data-value'),
    }))
    assert.equal(queued, 3)
    for (const { p, actor } of users) {
      if (actor === winner.actor) continue
      assert.equal(await button(p, '주문하기').isDisabled(), true)
      await p.getByRole('alert').filter({ hasText: '요청이 반영되지 않았습니다.' }).waitFor()
    }
    const shots = process.env.KKWARI_SCREENSHOTS
    if (shots && target === 'native' && delayed) {
      mkdirSync(shots, { recursive: true })
      for (const [label, user] of [
        ['winner', winner],
        ['refused', users.find((u) => u !== winner)],
      ]) {
        // Match the other visual suites. WebKit's screenshot helper attempts
        // to insert an inline stylesheet in this build, which our CSP disallows.
        if (user.name === 'chromium')
          await user.p.screenshot({ path: join(shots, 'last-copy-' + label + '.png') })
      }
    }
    for (const row of result.orderReadouts) {
      assert.equal(row.historyDialog, row.status === 200, 'only the winning customer should enter history')
      assert.equal(row.accepted, row.status === 200 ? 1 : 0)
      assert.equal(row.cart, row.status === 200 ? '0원' : '54,000원')
      assert.equal(row.warning.length > 0, row.status !== 200)
    }
    await button(winner.p, '주문 취소').click()
    await button(winner.p, '취소 확정').click()
    await all(({ live }) => metric(live, 'revenueKrw', 0))
    await all(async ({ p, actor }) => {
      await p.locator('main[data-sequence="' + db().Version + '"]').waitFor()
      if (actor === winner.actor) return
      assert.equal(await p.locator('aside .warning').count(), 0)
      assert.equal(await button(p, '주문하기').isEnabled(), true)
    })
    assert.deepEqual(
      [db().Orders.length, db().Available.blue, db().Available.ink, effects('market.cancel').length],
      [1, 84, 1, 1],
    )
    result.cancel = { orders: db().Orders.length, stock: [84, 1], winner: winner.actor, revenue: 0 }
    result.dom = await audit.finish()
    assert.deepEqual(errors, [])
    result.errors = errors
    return result
  } finally {
    releaseAck.resolve()
    globalThis.fetch = real
    await all(({ browser }) => browser.close())
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
const results = []
for (const target of ['native', 'wasm'])
  for (const delayed of [false, true]) {
    console.error('Last copy', target, delayed ? 'stock before acknowledgement' : 'direct response')
    results.push(await compete(target, delayed))
  }
console.log(JSON.stringify({ ok: true, results }))
