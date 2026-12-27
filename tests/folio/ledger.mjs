// Extra observable experiment. See experiments.ko.md for the independent totals.
// Only start/stop the sample and use its HTTP interface. No internal engine
// state, fabricated replies, or clock override. Inspect disk after shutdown.
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { startFolio } from '../../server/folio/site.mjs'
import { stream } from './wire.mjs'

const actors = ['seoyun', 'daon', 'seoyeon']
const labels = ['한서윤', '이다온', '김서연']
const items = [
  [['blue'], 31000],
  [['coast', 'sun'], 56000],
  [['lemon', 'lemon'], 56000],
  [['blue', 'sun'], 52000],
]
const returns = [1, 6, 11, 16, 21, 26]
const stock = { blue: 73, coast: 43, sun: 61, forest: 32, ink: 1, lemon: 24 }
const inventory = (rows) => Object.fromEntries(rows.map((p) => [p.sku, p.available]))
const row = ({ rows, code }) => {
  assert.equal(code, undefined)
  assert.equal(rows.length, 1)
  return rows[0]
}
const at = async (client, version) =>
  row(await client.until((v) => !v.busy && v.rows[0]?.sequence >= version))
const send = async (client, action, input = {}) => row(await client.send(action, input))
const sequenceRows = async (clients, revision) => Promise.all(clients.map((c) => at(c, revision)))
const body = (k) => '프린트 ' + (k + 1) + ' · 한 장씩 보관합니다. 🖼️'
const reply = (k) => '답글 ' + (k + 1) + ' · 잘 보았습니다.'

async function run(target) {
  const dir = mkdtempSync(join(tmpdir(), 'folio-cross-'))
  const file = join(dir, 'store.json')
  const history = actors.map(() => []),
    expected = { blue: 84, coast: 48, sun: 72, forest: 32, ink: 1, lemon: 36 }
  const clients = []
  let app, shops, feeds, live
  const physical = {}
  const started = performance.now()
  async function open() {
    app = await startFolio({
      file,
      target,
      trace: (e) => {
        if (e.type === 'http' && e.method !== 'GET') physical[e.action] = (physical[e.action] ?? 0) + 1
      },
    })
    async function connect(i, screen) {
      const c = await stream(app.urls[actors[i]], screen)
      clients.push(c)
      return c
    }
    shops = await Promise.all(actors.map((_, i) => connect(i, 'shop')))
    feeds = await Promise.all(actors.map((_, i) => connect(i, 'feed')))
    live = await connect(2, 'live')
    await send(live, 'pulse.read', { minutes: 15 })
  }
  async function close() {
    clients.splice(0).forEach((c) => c.close())
    await app?.close()
    app = undefined
  }
  function checkShops(views) {
    for (const [i, s] of views.entries()) {
      assert.deepEqual(inventory(s.products), expected)
      assert.equal(s.totalKrw, 0)
      assert.deepEqual(
        s.orders.map((o) => [o.orderNumber, o.amountKrw, o.stage === 'cancelled']),
        history[i],
      )
    }
  }
  async function final() {
    checkShops(shops.map((c) => row(c.read())))
    for (const [i, c] of feeds.entries()) {
      const { posts, comments } = row(c.read())
      assert.deepEqual([posts.length, comments.length], [24, 24])
      for (const [n, p] of posts.entries()) {
        const k = 27 - n,
          writer = (k + 1) % 3,
          reader = (k + 2) % 3
        assert.deepEqual(
          [p.body, p.author, p.canDelete, p.sku, p.likes, p.liked, p.replyCount],
          [body(k), labels[writer], i === writer, items[k % 4][0][0], 1, i === reader, 1],
        )
        assert.deepEqual(
          comments.filter((r) => r.postId === p.postId).map((r) => [r.body, r.author]),
          [[reply(k), labels[reader]]],
        )
      }
    }
    const stats = await at(live, 168)
    const { orderCount, revenueKrw, actionCount, sales } = stats
    assert.deepEqual([orderCount, revenueKrw, actionCount], [22, 1083000, 84])
    assert.deepEqual(inventory(sales), stock)
    const sold = sales.reduce((s, p) => s + p.sold, 0),
      productKrw = sales.reduce((s, p) => s + p.salesKrw, 0)
    assert.deepEqual([sold, productKrw], [39, 1068000])
    return {
      orderCount,
      revenueKrw,
      actionCount,
      sold,
      productKrw,
      stock: inventory(sales),
      visiblePosts: 24,
    }
  }
  try {
    await open()
    let active = 0,
      due = 0
    for (let k = 0; k < 28; k++) {
      const i = k % 3,
        author = (k + 1) % 3,
        other = (k + 2) % 3
      const [skus, amount] = items[k % 4],
        shop = shops[i]
      const add = (sku) => send(shop, 'market.adjust', { sku, direction: 'add' })
      const [, written] = await Promise.all([
        add(skus[0]),
        send(feeds[author], 'social.publish', { sku: skus[0], body: body(k) }),
      ])
      const postId = written.subject
      await at(feeds[other], written.sequence)
      await Promise.all([skus[1] && add(skus[1]), send(feeds[other], 'social.like', { postId })])
      assert.equal((await send(shop, 'market.review')).totalKrw, amount)
      const [placed, comment] = await Promise.all([
        send(shop, 'market.order'),
        send(feeds[other], 'social.comment', { postId, body: reply(k) }),
      ])
      const { orderNumber } = placed.orders[0]
      history[i].unshift([orderNumber, amount, false])
      for (const sku of skus) expected[sku]--
      active++
      due += amount
      const [views] = await Promise.all([
        sequenceRows(shops, placed.sequence),
        sequenceRows(feeds, comment.sequence),
      ])
      checkShops(views)
      let version = Math.max(placed.sequence, comment.sequence)
      if (returns.includes(k + 1)) {
        version = (await send(shop, 'market.cancel', { orderNumber })).sequence
        history[i][0][2] = true
        for (const sku of skus) expected[sku]++
        active--
        due -= amount
        checkShops(await sequenceRows(shops, version))
      }
      const stats = await at(live, version)
      assert.deepEqual(
        [stats.orderCount, stats.revenueKrw, stats.actionCount],
        [active, due, 3 * (k + 1)],
        'round ' + (k + 1),
      )
      assert.deepEqual(inventory(stats.sales), expected)
    }
    const result = await final()
    await close()
    const db = JSON.parse(readFileSync(file))
    assert.deepEqual(
      [
        db.Orders.length,
        db.Orders.filter((o) => o.Stage === 'cancelled').length,
        db.Posts.length,
        Object.keys(db.Operations).length,
      ],
      [28, 6, 31, 167],
    )
    assert.deepEqual(db.Available, stock)
    await open()
    assert.deepEqual(await final(), result)
    assert.deepEqual(physical, {
      'market.adjust': 49,
      'market.order': 28,
      'market.cancel': 6,
      'social.publish': 28,
      'social.like': 28,
      'social.comment': 28,
    })
    return {
      target,
      rounds: 28,
      writes: Object.keys(db.Operations).length,
      physical,
      ...result,
      reopened: true,
      ms: Math.round(performance.now() - started),
    }
  } finally {
    await close()
    rmSync(dir, { recursive: true, force: true })
  }
}
const results = []
for (const target of ['native', 'wasm']) results.push(await run(target))
console.log(JSON.stringify({ ok: true, results }, null, 2))
