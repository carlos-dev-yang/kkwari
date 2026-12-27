// Move the three engines into independent browser Workers. Run the regular
// hosted React screens at the same time, against the same temporary Go ledger.
// The test origin ships only checked packages and forwards effects, never keys.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { engines, root } from '../../node/cores.mjs'
import { launch } from '../../scripts/browser.mjs'
import { readBody } from '../../server/io.mjs'
import { buildGo } from '../../server/folio/go.mjs'
import { rest } from '../../server/folio/rest.mjs'
import { startFolio } from '../../server/folio/site.mjs'

const bin = buildGo()
const grants = { market: 'customer', pulse: 'observer', social: 'member' }
const files = new Map(),
  packages = {},
  results = []
for (const id of Object.keys(grants)) {
  const pkg = JSON.parse(execFileSync(root + 'kkwari', ['pack', id], { encoding: 'utf8' }))
  assert.ok(pkg.ok && pkg.cases && pkg.runs === pkg.cases * 6 && pkg.viewChecks >= 2)
  const { version, cases, runs, sizes } = pkg
  packages[id] = { version, cases, runs, wasm: sizes['engine.wasm'] }
  for (const f of Object.keys(sizes).filter((f) => f.endsWith('.mjs') || f === 'engine.wasm'))
    files.set('/' + id + '/' + f, readFileSync(root + pkg.dir + '/' + f))
}

for (const name of (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')) {
  const dir = mkdtempSync(join(tmpdir(), 'folio-worker-'))
  const file = join(dir, 'db.json'),
    trace = [],
    problems = [],
    loaded = []
  const app = await startFolio({ bin, file })
  const pool = engines(),
    core = pool.create('native')
  const perform = rest({ api: app.api, actor: 'daon', core, trace: (e) => trace.push(e.action) })
  const lifetime = new AbortController()
  let origin, browser
  const host = createServer(async (req, res) => {
    const end = (code, body = '', type = 'text/plain') =>
      res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }).end(body)
    try {
      if (!origin || req.headers.host !== new URL(origin).host) return end(403)
      if (req.method === 'GET') {
        if (req.url === '/')
          return end(
            200,
            '<!doctype html><title>Local worker test</title><link rel="icon" href="data:,">',
            'text/html',
          )
        if (req.url === '/favicon.ico') return end(204)
        if (!files.has(req.url)) return end(404)
        if (req.url.endsWith('.wasm')) loaded.push(req.url)
        return end(
          200,
          files.get(req.url),
          req.url.endsWith('.wasm') ? 'application/wasm' : 'text/javascript',
        )
      }
      if (req.method !== 'POST' || req.url !== '/effects' || req.headers.origin !== origin) return end(403)
      const { request } = await readBody(req, 8192, 'json', core.decode)
      const result = await perform(request, lifetime.signal)
      end(200, JSON.stringify(result), 'application/json')
    } catch (err) {
      problems.push(err.code ?? err.name)
      end(400)
    }
  })
  try {
    host.listen(0, '127.0.0.1')
    await once(host, 'listening')
    origin = 'http://127.0.0.1:' + host.address().port
    browser = await launch(name)
    const context = await browser.newContext({ viewport: { width: 1360, height: 900 } })
    context.setDefaultTimeout(8000)
    async function open(url) {
      const p = await context.newPage()
      p.on('pageerror', (e) => problems.push(e.message))
      p.on('console', (m) => {
        if (['warning', 'error'].includes(m.type())) problems.push(m.text())
      })
      p.on('response', (r) => {
        if (r.status() >= 400 || r.url().startsWith(app.api.url)) problems.push([r.status(), r.url()])
      })
      await p.goto(url)
      if (url !== origin) await p.locator('main[data-sequence]').waitFor()
      return p
    }
    const [client, shop, feed, live] = await Promise.all([
      open(origin),
      open(app.urls.seoyun + '/shop'),
      open(app.urls.seoyun + '/feed'),
      open(app.urls.seoyeon + '/live'),
    ])
    const group = await client.evaluateHandle(async (grants) => {
      const owners = {}
      for (const [id, grant] of Object.entries(grants)) {
        const { openView, httpEffects } = await import('/' + id + '/index.mjs')
        owners[id] = await openView({
          scope: 'review',
          grants: [grant],
          perform: httpEffects('/effects', {}),
        })
      }
      return owners
    }, grants)
    const send = (action, input = {}) =>
      group.evaluate(
        async (owners, { action, input }) => {
          const c = owners[action.split('.')[0]].controller
          const offer = c.getSnapshot().actions.find((a) => a.action === action)
          if (!offer) throw Error('No offer for ' + action)
          try {
            const view = await c.send(offer, input)
            if (view.code) return view.code
            return view.rows[0]
          } catch (err) {
            return err.code
          }
        },
        { action, input },
      )
    const metric = (key, value) =>
      live.locator('[data-metric="' + key + '"][data-value="' + value + '"]').waitFor()
    assert.deepEqual(
      loaded.sort(),
      Object.keys(grants)
        .map((id) => '/' + id + '/engine.wasm')
        .sort(),
    )
    assert.equal((await send('market.read')).units, 0)
    assert.equal(await send('market.adjust', { sku: 'blue', direction: 1 }), 'INVALID_INPUT')
    assert.deepEqual(trace, ['market.read'])
    assert.equal((await send('market.adjust', { sku: 'blue', direction: 'add' })).totalKrw, 31000)
    assert.equal((await send('market.adjust', { sku: 'sun', direction: 'add' })).totalKrw, 52000)
    assert.equal((await send('market.review')).reviewing, true)
    const order = await send('market.order')
    assert.equal(order.orders[0].amountKrw, 52000)
    await metric('revenueKrw', 52000)
    await shop.getByRole('button', { name: '블루 가든 28,000원 상세 보기' }).click()
    await shop.getByText('아트 프린트 · 남은 수량 83장', { exact: true }).waitFor()
    assert.equal(await shop.locator('aside [data-total]').getAttribute('data-total'), '0')
    const body = '웹 워커에서 주문한 두 작품입니다.'
    await send('social.read')
    const { subject } = await send('social.publish', { body, sku: 'blue' })
    const entry = feed.locator('article').filter({ hasText: body })
    await entry.getByRole('button', { name: '좋아요 0' }).click()
    await entry.getByRole('button', { name: '좋아요 1' }).waitFor()
    const post = (await send('social.read')).posts.find((p) => p.postId === subject)
    assert.deepEqual([post.likes, post.liked, post.canDelete], [1, false, true])
    const before = await send('pulse.read', { minutes: 5 })
    assert.deepEqual([before.orderCount, before.revenueKrw, before.actionCount], [1, 52000, 2])
    await send('market.cancel', { orderNumber: order.orders[0].orderNumber })
    await metric('revenueKrw', 0)
    await shop.getByText('아트 프린트 · 남은 수량 84장', { exact: true }).waitFor()
    const after = await send('pulse.tick')
    assert.deepEqual([after.orderCount, after.revenueKrw, after.actionCount], [0, 0, 2])
    const d = JSON.parse(readFileSync(file))
    assert.equal(d.Orders.length, 1)
    assert.deepEqual(
      [d.Orders[0].Account, d.Orders[0].Amount, d.Available.blue, d.Available.sun],
      ['daon', 52000, 84, 72],
    )
    assert.deepEqual(d.Posts.at(-1).Hearts, { seoyun: true })
    assert.deepEqual(trace, [
      'market.read',
      'market.adjust',
      'market.adjust',
      'market.order',
      'social.read',
      'social.publish',
      'social.read',
      'pulse.read',
      'market.cancel',
      'pulse.tick',
    ])
    assert.ok(
      await group.evaluate(async (owners) => {
        for (const o of Object.values(owners)) await o.close()
        return Object.values(owners).every((o) => !o.controller.getSnapshot().rows.length)
      }),
    )
    assert.deepEqual(problems, [])
    results.push({
      name,
      version: browser.version(),
      loaded,
      trace,
      orderKrw: d.Orders[0].Amount,
      afterCancelKrw: after.revenueKrw,
      likes: post.likes,
      problems,
    })
  } finally {
    lifetime.abort()
    await browser?.close()
    host.closeAllConnections()
    await new Promise((r) => host.close(r))
    await core.close()
    pool.close()
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
console.log(JSON.stringify({ ok: true, packages, results }))
