// Run with "node docs/folio-checks/fanout.mjs" from the repository root after npm run build:tools.
// See fanout.ko.md for the predeclared expectations. Only start/stop the local
// instance and use the same client protocols as the application and API tools.
import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
const root = process.cwd()
const { WebSocket } = createRequire(join(root, 'package.json'))('ws')
const { stream } = await import(root + '/tests/folio/wire.mjs')
const { startFolio } = await import(root + '/server/folio/site.mjs')
const actors = ['seoyun', 'daon', 'seoyeon']
const pages = ['shop', 'feed', 'live']
async function check(copies, target) {
  const dir = mkdtempSync(join(tmpdir(), 'folio-fanout-'))
  const file = join(dir, 'fresh.json')
  const requests = []
  const app = await startFolio({
    file,
    target,
    trace: (r) => {
      if (r.type === 'http') requests.push([r.method, r.status])
    },
  })
  const observers = [],
    shops = [],
    feeds = []
  const errors = []
  let finished = false
  try {
    for (const [i, actor] of actors.entries()) {
      const origin = app.urls[actor]
      shops.push(await stream(origin, 'shop'))
      feeds.push(await stream(origin, 'feed'))
      for (let n = 0; n < copies; n++)
        for (const page of pages) {
          const socket = new WebSocket(origin.replace('http:', 'ws:') + '/' + page + '/view/events', {
            origin,
          })
          const state = { i, page, socket, sequence: 0, frames: 0, row: null }
          observers.push(state)
          socket.on('message', (text) => {
            if (finished) return
            try {
              const packet = JSON.parse(text.toString())
              assert.ok(
                packet.view?.revision && !packet.view.code,
                'subscription ' + (packet.error ?? packet.view?.code),
              )
              const row = packet.view.rows[0]
              assert.ok(row.sequence > 0 && row.sequence >= state.sequence, page + ' rollback')
              state.sequence = row.sequence
              state.frames++
              state.row = row
            } catch (error) {
              errors.push(error.message)
            }
          })
          socket.on('error', (e) => errors.push(e.message))
          socket.on('close', () => {
            if (!finished) errors.push('unexpected close ' + page)
          })
        }
    }
    async function waitFor(predicate) {
      const start = performance.now()
      while (!observers.every(predicate)) {
        assert.deepEqual(errors, [])
        if (performance.now() - start > 9000)
          throw Error(
            'missing updates: ' +
              observers
                .filter((v) => !predicate(v))
                .map((v) => [v.i, v.page, v.sequence])
                .join(' / '),
          )
        await delay(3)
      }
    }
    await waitFor((v) => v.sequence === 1)
    const market = [1, 1, 1]
    let timeline = 1,
      live = 1
    const history = [[], [], []]
    const ledger = () => JSON.parse(readFileSync(file, 'utf8'))
    const checkpoints = []
    const send = async (c, key, input = {}) => {
      const result = await c.send(key, input)
      assert.equal(result.code, undefined, key)
      return result.rows[0]
    }
    const prep = async () => {
      await Promise.all([
        ...shops.map((c, i) => c.until((v) => v.rows[0].sequence >= market[i] && !v.busy)),
        ...feeds.map((c) => c.until((v) => v.rows[0].sequence >= timeline && !v.busy)),
      ])
    }
    const began = performance.now()
    for (let n = 0; n < 6; n++) {
      const buyer = n % 3,
        reader = (buyer + 1) % 3,
        voter = (buyer + 2) % 3
      const body = '프린트 전시 ' + (n + 1)
      let id, order
      for (let step = 0; step < 3; step++) {
        await prep()
        if (step === 1) assert.equal((await send(shops[buyer], 'market.review')).totalKrw, 31000)
        const started = performance.now()
        const [sale, feed] = await Promise.all([
          step === 0
            ? send(shops[buyer], 'market.adjust', { direction: 'add', sku: 'blue' })
            : step === 1
              ? send(shops[buyer], 'market.order')
              : send(shops[buyer], 'market.cancel', { orderNumber: order }),
          step === 0
            ? send(feeds[buyer], 'social.publish', { sku: 'blue', body })
            : step === 1
              ? send(feeds[reader], 'social.comment', { body: '둘러봤습니다.', postId: id })
              : send(feeds[voter], 'social.like', { postId: id }),
        ])
        if (step === 0) {
          id = feed.posts[0].postId
          market[buyer] = sale.sequence
        } else {
          market.fill(sale.sequence)
          if (step === 1) {
            order = sale.orders[0].orderNumber
            history[buyer].unshift([order, 31000, 'ordered'])
          } else history[buyer][0][2] = 'cancelled'
        }
        timeline = feed.sequence
        live = Math.max(sale.sequence, feed.sequence)
        assert.equal(live, 3 + 2 * (3 * n + step))
        await waitFor(
          (v) => v.sequence === (v.page === 'shop' ? market[v.i] : v.page === 'feed' ? timeline : live),
        )
        const waited = performance.now() - started
        for (const { i, page, row } of observers) {
          const sold = step === 1 ? 1 : 0
          if (page === 'shop') {
            assert.equal(row.totalKrw, step === 0 && i === buyer ? 31000 : 0)
            assert.equal(row.products.find((p) => p.sku === 'blue').available, 84 - sold)
            assert.deepEqual(
              row.orders.map((o) => [o.orderNumber, o.amountKrw, o.stage]),
              history[i],
            )
          }
          if (page === 'feed') {
            const post = row.posts[0]
            assert.equal(row.posts.length, 4 + n)
            assert.deepEqual(
              [post.body, post.canDelete, post.replyCount, post.likes, post.liked],
              [body, i === buyer, step === 0 ? 0 : 1, step === 2 ? 1 : 0, step === 2 && i === voter],
            )
          }
          if (page === 'live') {
            assert.equal(row.points.length, 60)
            assert.deepEqual(
              [row.orderCount, row.revenueKrw, row.actionCount],
              [sold, 31000 * sold, 3 * n + step + 1],
            )
            assert.equal(row.sales.find((s) => s.sku === 'blue').available, 84 - sold)
          }
        }
        const stored = ledger()
        assert.equal(stored.Version, live)
        assert.equal(stored.Available.blue, step === 1 ? 83 : 84)
        checkpoints.push({ version: live, elapsedMs: Math.round(waited * 10) / 10 })
      }
    }
    const elapsedMs = Math.round(performance.now() - began)
    assert.ok(elapsedMs < 60000)
    const { Orders, Posts, Operations, Available } = ledger()
    assert.deepEqual(
      [
        Orders.length,
        Orders.filter((o) => o.Stage === 'cancelled').length,
        Posts.length,
        Object.keys(Operations).length,
        Available.blue,
      ],
      [6, 6, 9, 36, 84],
    )
    assert.equal(requests.filter(([m]) => m !== 'GET').length, 36)
    assert.ok(requests.every(([, code]) => code === 200))
    assert.deepEqual(errors, [])
    return {
      target,
      subscriptions: observers.length,
      commandSessions: 6,
      elapsedMs,
      checkpoints,
      requests: requests.length,
      storedWrites: 36,
      orders: 6,
      cancelled: 6,
      remaining: Available.blue,
      posts: Posts.length,
      actions: 18,
      revenueKrw: 0,
      observations: 18 * observers.length,
      receivedFrames: observers.reduce((n, o) => n + o.frames, 0),
    }
  } finally {
    finished = true
    for (const v of observers) v.socket.close()
    for (const client of [...shops, ...feeds]) client.close()
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
const results = []
for (const target of ['native', 'wasm'])
  for (const n of [1, 4]) {
    const r = await check(n, target)
    console.error(target, r.subscriptions, r.observations, r.elapsedMs)
    results.push(r)
  }
console.log(JSON.stringify({ ok: true, results }, null, 2))
