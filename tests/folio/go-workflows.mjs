// Independent acceptance values. These are actual HTTP writes to a Go child
// with its own database. No laboratory fixtures, embedded services or mocks.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openLab } from '../../node/lab.mjs'
import { rest } from '../../server/folio/rest.mjs'
import { engines } from '../../node/cores.mjs'
import { buildGo, startGo } from '../../server/folio/go.mjs'
import { startHub, openTask } from '../../server/folio/session.mjs'
import { offerFor } from '../../runtime/controller.mjs'
import { submit, controllerRpc } from '../../adapters/intents.mjs'
import { MCP_PROTOCOL } from '../../adapters/mcp.mjs'

const bin = buildGo()
async function harness(t, target = 'native', config = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'folio-go-')),
    file = join(dir, 'store.json')
  const pool = engines(),
    api = await startGo({ bin, file }),
    trace = []
  const hub = await startHub({ pool, api, trace: (event) => trace.push(event) })
  const owners = []
  t.after(async () => {
    await Promise.all(owners.map((o) => o.close()))
    await hub.close()
    pool.close()
    await api.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return {
    trace,
    api,
    pool,
    hub,
    file,
    async open(module, actor = 'seoyun', opts = {}) {
      const owner = await openTask({
        pool,
        api,
        actor,
        module,
        target,
        hub,
        trace: (event) => trace.push(event),
        ...config,
        ...opts,
      })
      owners.push(owner)
      return owner.controller
    },
    db: () => JSON.parse(readFileSync(file, 'utf8')),
  }
}
const row = (c) => c.getSnapshot().rows[0]
const intent = (c, action, input = {}) => ({ revision: c.getSnapshot().revision, action, input })
const send = async (c, action, input) => c.send(offerFor(c, intent(c, action)), input)
const cli = (c, action, input) => submit(c, JSON.stringify(intent(c, action, input)))
function until(c, predicate) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      off()
      reject(Error('Did not converge: ' + JSON.stringify(c.getSnapshot()).slice(0, 600)))
    }, 4800)
    const next = () => {
      if (!c.getSnapshot().busy && predicate(row(c), c.getSnapshot())) {
        off()
        clearTimeout(timeout)
        resolve(row(c))
      }
    }
    const off = c.subscribe(next)
    next()
  })
}
const adjust = (c, sku, direction = 'add') => send(c, 'market.adjust', { sku, direction })
const added = (sku) => ({ sku, direction: 'add' })
for (const target of ['native', 'wasm']) {
  test(target + ' rejects untyped delivery terms and withdraws a review if delivery changes', async (t) => {
    const { api, pool, trace, db } = await harness(t, target, { hub: null })
    const go = rest({ api, actor: 'seoyun', core: pool.create(target), trace: (e) => trace.push(e) })
    const broken = [
      undefined,
      null,
      [],
      {},
      { freeFromKrw: '50000', feeKrw: 3000 },
      { freeFromKrw: 50000, feeKrw: false },
      { freeFromKrw: -1, feeKrw: 0 },
      { freeFromKrw: 0, feeKrw: 1 },
      { freeFromKrw: 50000, feeKrw: 1.5 },
      { freeFromKrw: 50000, feeKrw: 1000001 },
      { freeFromKrw: 50000, feeKrw: 3000, enabled: 'false' },
    ]
    let change = false
    const { session } = await openLab(pool, {
      target,
      scope: 'review',
      async perform(effect, signal) {
        const result = await go(effect, signal)
        if (broken.length) {
          const next = broken.shift()
          if (next === undefined) delete result.data.delivery
          else result.data.delivery = next
        } else if (change) result.data.delivery = { freeFromKrw: 60000, feeKrw: 4500 }
        return result
      },
    })
    try {
      while (broken.length) {
        const rejected = await session.dispatch('market.read')
        assert.equal(rejected.code, 'INVALID_RESPONSE')
        assert.equal(rejected.phase, 'marketStale')
        assert.equal(rejected.storefront, undefined)
      }
      await session.dispatch('market.read')
      await session.dispatch('market.adjust', added('blue'))
      const reviewed = await session.dispatch('market.review')
      assert.equal(reviewed.storefront.totalKrw, 31000)
      assert.equal(reviewed.storefront.reviewing, true)
      assert.equal(reviewed.storefront.reviewInvalidatedAt, 0)
      change = true
      const update = await session.dispatch('market.read')
      assert.equal(update.storefront.totalKrw, 32500)
      assert.equal(update.storefront.reviewing, false)
      assert.equal(update.storefront.reviewInvalidatedAt, update.storefront.sequence)
      const same = await session.dispatch('market.read')
      assert.equal(same.storefront.reviewInvalidatedAt, update.storefront.sequence)
      const again = await session.dispatch('market.review')
      assert.equal(again.storefront.reviewInvalidatedAt, 0)
      const voluntary = await session.dispatch('market.back')
      assert.equal(voluntary.storefront.reviewInvalidatedAt, 0)
      assert.equal(http(trace, 'market.order').length, 0)
      assert.equal(db().Orders, null)
    } finally {
      await session.close()
    }
  })
  test(
    target + ' rejects mismatched, missing and malformed order receipts without repeating a write',
    async (t) => {
      const { api, pool, db, trace } = await harness(t, target, { hub: null })
      const go = rest({ api, actor: 'seoyun', core: pool.create(target), trace: (e) => trace.push(e) })
      const corrupt = [
        (d) => {
          delete d.confirmed
        },
        (d) => {
          d.confirmed = null
        },
        (d) => {
          d.confirmed.amountKrw = '31000'
        },
        (d) => {
          d.confirmed.items = '다른 주문'
        },
        (d) => {
          d.confirmed.orderNumber = 'F999'
        },
        (d) => {
          d.confirmed.amountKrw = d.orders[0].amountKrw = 31001
        },
        (d) => {
          d.confirmed.quantity = d.orders[0].quantity = 2
        },
        (d) => {
          d.orders = []
        },
      ]
      const { session } = await openLab(pool, {
        target,
        scope: 'review',
        async perform(effect, signal) {
          const r = await go(effect, signal)
          if (['market.order', 'market.status'].includes(effect.action)) corrupt.shift()?.(r.data)
          return r
        },
      })
      try {
        await session.dispatch('market.read')
        await session.dispatch('market.adjust', added('blue'))
        await session.dispatch('market.review')
        let result = await session.dispatch('market.order')
        while (true) {
          assert.equal(result.code, 'INVALID_RESPONSE')
          assert.equal(result.phase, 'marketUnknown')
          assert.equal(result.storefront.orders.length, 0)
          if (corrupt.length === 0) break
          result = await session.dispatch('market.status')
        }
        result = await session.dispatch('market.status')
        assert.equal(result.phase, 'marketReady')
        assert.equal(result.storefront.orders[0].amountKrw, 31000)
        assert.equal(http(trace, 'market.order').length, 1)
        assert.equal(db().Orders.length, 1)
      } finally {
        await session.close()
      }
    },
  )
  test(target + ' real REST → Rust → independent viewers, order and cancellation', async (t) => {
    const { open, db, trace } = await harness(t, target)
    const [shop, peer, live, other] = await Promise.all([
      open('market'),
      open('market'),
      open('pulse'),
      open('market', 'daon'),
    ])
    assert.equal(row(shop).products.length, 6)
    assert.deepEqual(row(shop).orders, [])
    assert.equal(row(live).points.length, 60)
    assert.equal(row(live).orderCount, 0)
    assert.doesNotMatch(JSON.stringify(shop.getSnapshot()), /nextReference|cartRevision|Bearer /)
    const stale = shop.getSnapshot().actions.find((a) => a.action === 'market.adjust')
    await cli(shop, 'market.adjust', added('blue'))
    assert.equal(row(shop).totalKrw, 31000)
    await assert.rejects(shop.send(stale, added('blue')), { code: 'STALE_VIEW' })
    await adjust(shop, 'sun')
    const cart = await until(peer, (r) => r.units === 2)
    assert.deepEqual([cart.subtotalKrw, cart.shippingKrw, cart.totalKrw], [52000, 0, 52000])
    assert.equal(row(other).units, 0)
    await send(shop, 'market.review')
    const confirmation = shop.getSnapshot().actions.find((a) => a.action === 'market.order')
    await adjust(peer, 'sun', 'remove')
    await until(shop, (r) => !r.reviewing && r.totalKrw === 31000)
    assert.equal(row(shop).reviewInvalidatedAt, row(shop).sequence)
    assert.equal(row(peer).reviewInvalidatedAt, 0)
    await assert.rejects(shop.send(confirmation, {}), { code: 'STALE_VIEW' })
    await adjust(shop, 'sun')
    assert.equal(row(shop).reviewInvalidatedAt, 0)
    await send(shop, 'market.review')
    await cli(shop, 'market.order')
    assert.equal(row(shop).reviewInvalidatedAt, 0)
    assert.equal(row(shop).orders[0].amountKrw, 52000)
    assert.equal(row(shop).units, 0)
    assert.equal(db().Orders.length, 1)
    assert.equal(db().Available.blue, 83)
    const number = row(shop).orders[0].orderNumber
    const report = await until(live, (r) => r.orderCount === 1)
    assert.deepEqual([report.revenueKrw, report.sales[0].sold, report.sales[2].salesKrw], [52000, 1, 24000])
    assert.ok(!JSON.stringify(report).includes(number))
    assert.deepEqual(row(other).orders, [])
    await until(peer, (r) => r.orders[0]?.orderNumber === number)
    await send(peer, 'market.cancel', { orderNumber: number })
    await until(shop, (r) => r.orders[0].stage === 'cancelled')
    await until(live, (r) => r.orderCount === 0 && r.sales[2].sold === 0)
    assert.equal(db().Available.blue, 84)
    assert.equal(trace.filter((e) => e.type === 'http' && e.action === 'market.order').length, 1)
  })
  test(
    target + ' real POST loses its response, recovers once, MCP and another account see the same thread',
    async (t) => {
      const { open, trace, db } = await harness(t, target)
      const a = await open('social', 'seoyun', {
        intercept: ({ action }) => {
          if (action === 'social.publish') throw Error('drop after commit')
        },
      })
      const b = await open('social', 'daon')
      const chart = await open('pulse')
      await assert.rejects(send(a, 'social.publish', { sku: 'blue', body: '   ' }), { code: 'INVALID_INPUT' })
      const body = '첫 작품 <strong>리뷰</strong>'
      await cli(a, 'social.publish', { sku: 'blue', body })
      const id = row(a).posts[0].postId
      assert.equal(row(a).posts[0].canDelete, true)
      const thread = await until(b, (r) => r.posts[0].postId === id)
      assert.equal(thread.posts[0].canDelete, false)
      await assert.rejects(send(b, 'social.delete', { postId: id }), { code: 'NOT_ALLOWED' })
      const rpc = controllerRpc(b)
      await rpc({
        jsonrpc: '2.0',
        id: 0,
        method: 'initialize',
        params: {
          protocolVersion: MCP_PROTOCOL,
          clientInfo: { name: 'client', version: '1' },
          capabilities: {},
        },
      })
      await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' })
      const like = await rpc({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'view_send', arguments: intent(b, 'social.like', { postId: id }) },
      })
      assert.equal(like.result.structuredContent.rows[0].posts[0].liked, true)
      await send(b, 'social.comment', { postId: id, body: '멋져요' })
      const changed = await until(a, (r) => r.posts[0].replyCount === 1)
      assert.deepEqual(
        [changed.posts[0].liked, changed.posts[0].likes, changed.comments[0].body],
        [false, 1, '멋져요'],
      )
      await until(chart, (r) => r.actionCount === 3)
      assert.equal(db().Posts.filter((p) => p.Body === body).length, 1)
      const effects = trace.filter(
        (e) => e.type === 'http' && ['social.publish', 'social.status'].includes(e.action),
      )
      assert.deepEqual(
        effects.map((e) => [e.method, e.status]),
        [
          ['POST', 200],
          ['GET', 200],
        ],
      )
      await send(a, 'social.delete', { postId: id })
      await until(b, (r) => r.posts.every((p) => p.postId !== id))
    },
  )
}

// Faults are applied *after* a real HTTP response. Never replace a fact.
const disconnectAfter =
  (actions) =>
  ({ action }) => {
    if (actions.delete(action)) throw Error('response did not arrive')
  }
const http = (trace, action) => trace.filter((e) => e.type === 'http' && e.action === action)
const waitFor = async (predicate) => {
  const until = performance.now() + 4500
  while (!predicate()) {
    if (performance.now() >= until) throw Error('no progress in 4500ms')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}
for (const target of ['native', 'wasm']) {
  for (const lost of [false, true]) {
    test(
      target +
        ' a newer automatic read cannot relabel a committed post · ' +
        (lost ? 'lost GET' : 'delivered GET'),
      async (t) => {
        const { open, trace, hub, db } = await harness(t, target)
        const gate = Promise.withResolvers()
        let blocked = true,
          fail = false
        const a = await open('social', 'seoyun', {
          intercept: async ({ action }) => {
            if (action === 'social.publish' && blocked) {
              blocked = false
              await gate.promise
            } else if (action === 'social.read' && fail) {
              fail = false
              throw Error('lost only the following GET')
            }
          },
        })
        const b = await open('social', 'daon')
        const submitted = send(a, 'social.publish', { body: '첫 번째 소식', sku: 'none' })
        try {
          await until(b, (r) => r.posts[0].body === '첫 번째 소식')
          await send(b, 'social.publish', { body: '두 번째 소식', sku: 'none' })
          await waitFor(() => hub.current().social === row(b).sequence)
          fail = lost
        } finally {
          gate.resolve()
        }
        const receipt = await submitted
        assert.equal(receipt.code, undefined)
        assert.equal(receipt.rows[0].outcome, 'publish')
        assert.equal(receipt.rows[0].posts[0].body, '첫 번째 소식')
        if (lost) await until(a, (r, v) => v.code === 'TRANSPORT' && r.posts[0].body === '첫 번째 소식')
        await until(a, (r) => r?.posts[0].body === '두 번째 소식')
        assert.equal(row(a).outcome, 'read')
        assert.equal(row(a).posts[1].body, '첫 번째 소식')
        assert.ok(row(a).sequence > receipt.rows[0].sequence)
        assert.equal(db().Posts.length, 5)
        assert.equal(http(trace, 'social.publish').length, 2)
      },
    )
  }
  test(target + ' the order receipt survives a newer basket and a lost refresh', async (t) => {
    const { open, trace, hub, db } = await harness(t, target)
    const gate = Promise.withResolvers()
    let fail = false
    const buyer = await open('market', 'seoyun', {
      intercept: async ({ action }) => {
        if (action === 'market.order') await gate.promise
        if (action === 'market.read' && fail) {
          fail = false
          throw Error('lost basket read')
        }
      },
    })
    await adjust(buyer, 'blue')
    await send(buyer, 'market.review')
    const peer = await open('market')
    const purchase = send(buyer, 'market.order')
    try {
      await until(peer, (store) => store.orders.length === 1)
      await adjust(peer, 'sun')
      await waitFor(() => hub.current()['market.seoyun'] === row(peer).sequence)
      fail = true
    } finally {
      gate.resolve()
    }
    const paid = await purchase
    assert.equal(paid.code, undefined)
    const confirmed = paid.rows[0]
    assert.equal(confirmed.outcome, 'order')
    assert.equal(confirmed.units, 0)
    assert.equal(confirmed.orders[0].amountKrw, 31000)
    await until(buyer, (store, view) => view.code === 'TRANSPORT' && store.units === 0)
    await until(buyer, (store) => store.totalKrw === 27000)
    assert.ok(row(buyer).sequence > confirmed.sequence)
    assert.equal(row(buyer).orders.length, 1)
    assert.equal(row(buyer).orders[0].amountKrw, 31000)
    assert.equal(db().Orders.length, 1)
    assert.equal(http(trace, 'market.order').length, 1)
    assert.equal(http(trace, 'market.adjust').length, 2)
  })
  test(target + ' two lost replies expose only a receipt query, never a second checkout', async (t) => {
    const { open, trace, db } = await harness(t, target)
    const shop = await open('market', 'seoyun', {
      intercept: disconnectAfter(new Set(['market.order', 'market.status'])),
    })
    await adjust(shop, 'ink')
    await send(shop, 'market.review')
    const result = await send(shop, 'market.order')
    assert.equal(result.code, 'TRANSPORT')
    assert.deepEqual(
      result.actions.map((a) => a.action),
      ['market.status'],
    )
    assert.equal(row(shop).reviewInvalidatedAt, 0)
    assert.equal(row(shop).reviewing, false, 'an uncertain order cannot still be presented for approval')
    assert.equal(row(shop).totalKrw, 29000)
    assert.equal(db().Available.ink, 0)
    await send(shop, 'market.status')
    assert.equal(row(shop).orders[0].amountKrw, 29000)
    assert.equal(row(shop).units, 0)
    assert.equal(http(trace, 'market.order').length, 1)
    assert.equal(http(trace, 'market.status').length, 2)
    assert.equal(db().Orders.length, 1)
  })
  test(target + ' lost comment and like with simultaneous updates and independent permissions', async (t) => {
    const { open, trace, db } = await harness(t, target)
    const a = await open('social', 'seoyun', {
      intercept: disconnectAfter(new Set(['social.comment', 'social.like'])),
    })
    const b = await open('social', 'daon')
    const postId = row(a).posts[0].postId
    const text = '한 번만 기록해야 해요'
    const first = send(a, 'social.comment', { postId, body: text })
    await until(b, (r) => r.posts[0].replyCount === 1)
    await assert.rejects(send(a, 'social.comment', { postId, body: text }), { code: 'NOT_ALLOWED' })
    await send(b, 'social.comment', { postId, body: '답글이에요' })
    await first
    await until(a, (r) => r.posts[0].replyCount === 2)
    await send(a, 'social.like', { postId })
    assert.equal(row(a).posts[0].liked, true)
    const entry = db().Posts.find((p) => p.ID === postId)
    assert.equal(entry.Comments.length, 2)
    assert.equal(entry.Comments.filter((c) => c.Body === text).length, 1)
    assert.equal(http(trace, 'social.status').length, 2)
    assert.equal(http(trace, 'social.like').length, 1)
  })
  test(target + ' a racing pair competes for the last copy without partial stock changes', async (t) => {
    const { open, trace, db } = await harness(t, target)
    // Suppress notifications for two shoppers to force an actual server race.
    const shelves = await Promise.all(['seoyun', 'daon'].map((actor) => open('market', actor, { hub: null })))
    const live = await open('pulse')
    for (const shelf of shelves) {
      await adjust(shelf, 'blue')
      await adjust(shelf, 'ink')
      await send(shelf, 'market.review')
    }
    const results = await Promise.all(shelves.map((c) => send(c, 'market.order')))
    assert.deepEqual(
      http(trace, 'market.order')
        .map((e) => e.status)
        .sort(),
      [200, 409],
    )
    const loser = results.findIndex((r) => r.code === 'STALE_RESOURCE')
    assert.ok(loser !== -1)
    assert.equal(results[1 - loser].rows[0].orders[0].amountKrw, 54000)
    await send(shelves[loser], 'market.read')
    assert.equal(row(shelves[loser]).shortage, true)
    assert.equal(row(shelves[loser]).units, 2)
    await assert.rejects(send(shelves[loser], 'market.review'), { code: 'NOT_ALLOWED' })
    await adjust(shelves[loser], 'ink', 'remove')
    assert.equal(row(shelves[loser]).totalKrw, 31000)
    const report = await until(live, (r) => r.orderCount === 1)
    assert.equal(report.revenueKrw, 54000)
    assert.deepEqual([db().Orders.length, db().Available.blue, db().Available.ink], [1, 83, 0])
  })
  test(
    target + ' notifications crossing a delayed GET are folded before a single visible update',
    async (t) => {
      const { open, trace, hub } = await harness(t, target)
      const gate = Promise.withResolvers(),
        started = Promise.withResolvers()
      let block = false
      const subscriber = await open('market', 'seoyun', {
        intercept: async ({ action }) => {
          if (action === 'market.read' && block) {
            block = false
            started.resolve()
            await gate.promise
          }
        },
      })
      const publisher = await open('market')
      const visible = []
      subscriber.subscribe(() => visible.push([row(subscriber)?.units, subscriber.getSnapshot().busy]))
      block = true
      try {
        await adjust(publisher, 'blue')
        await started.promise
        for (const sku of ['sun', 'sun', 'blue']) await adjust(publisher, sku)
        await waitFor(() => hub.current()['market.seoyun'] === row(publisher).sequence)
        assert.deepEqual(visible, [])
      } finally {
        gate.resolve()
      }
      await until(subscriber, (r) => r.units === 4)
      assert.deepEqual(visible, [[4, false]])
      assert.equal(http(trace, 'market.read').length, 4) // two initial reads, one delayed, one catch-up
    },
  )
  test(target + ' stream reconnect resumes from server state with no implicit writes', async (t) => {
    const { open, trace, hub } = await harness(t, target)
    const consumer = await open('social', 'daon')
    const producer = await open('social', 'seoyun', { hub: null })
    hub.disconnect()
    const body = '연결이 끊긴 동안 남긴 글'
    await send(producer, 'social.publish', { sku: 'sun', body })
    await until(consumer, (r) => r.posts[0].body === body)
    assert.equal(hub.connected(), true)
    assert.equal(http(trace, 'social.publish').length, 1)
    assert.ok(trace.filter((e) => e.type === 'notice').length >= 2)
  })
  test(
    target + ' stale tick keeps a whole previous report and pause freezes reads until resume',
    async (t) => {
      const { open, trace } = await harness(t, target, { clock: false })
      const live = await open('pulse', 'seoyun', { intercept: disconnectAfter(new Set(['pulse.tick'])) })
      const writer = await open('social')
      const before = row(live)
      const stale = await send(live, 'pulse.tick')
      assert.equal(stale.code, 'TRANSPORT')
      assert.deepEqual(row(live), before)
      await send(live, 'pulse.read', { minutes: 5 })
      await send(live, 'pulse.pause')
      const snapshot = live.getSnapshot()
      const reads = http(trace, 'pulse.tick').length
      await send(writer, 'social.publish', { body: '새 작품', sku: 'lemon' })
      assert.equal(live.getSnapshot(), snapshot)
      assert.equal(http(trace, 'pulse.tick').length, reads)
      await send(live, 'pulse.resume')
      assert.equal(row(live).minutes, 5)
      assert.equal(row(live).points.length, 60)
      assert.equal(row(live).actionCount, 1)
      assert.equal(http(trace, 'pulse.resume').length, 1)
      assert.equal(http(trace, 'pulse.tick').length, reads)
    },
  )
}

for (const target of ['native', 'wasm']) {
  test(
    target + ' an automatic sample crossing pause preserves only equivalent observation controls',
    async (t) => {
      const { open, trace, hub } = await harness(t, target, { clock: false })
      const gate = Promise.withResolvers(),
        started = Promise.withResolvers()
      let block = true
      const live = await open('pulse', 'seoyun', {
        intercept: async ({ action }) => {
          if (action === 'pulse.tick' && block) {
            block = false
            started.resolve()
            await gate.promise
          }
        },
      })
      const writer = await open('social')
      const prior = live.getSnapshot()
      const pause = intent(live, 'pulse.pause')
      try {
        await send(writer, 'social.publish', { body: '잠시 멈춤', sku: 'sun' })
        await started.promise
        const pausing = send(live, 'pulse.pause')
        gate.resolve()
        const result = await pausing
        assert.equal(result.rows[0].paused, true)
        assert.equal(row(live).actionCount, 1)
        assert.notEqual(prior.revision, result.revision)
        await assert.rejects(submit(live, JSON.stringify(pause)), { code: 'STALE_VIEW' })
        await send(live, 'pulse.resume')
        const controls = live.getSnapshot()
        await send(writer, 'social.publish', { body: '한 장 더', sku: 'ink' })
        await until(live, (r) => r.actionCount === 2)
        assert.equal(hub.current().pulse, row(live).sequence)
        assert.equal(live.getSnapshot().revision, controls.revision)
        assert.notEqual(live.getSnapshot(), controls)
        await live.send(
          controls.actions.find((a) => a.action === 'pulse.read'),
          { minutes: 5 },
        )
        assert.equal(row(live).minutes, 5)
        assert.notEqual(live.getSnapshot().revision, controls.revision)
        assert.equal(http(trace, 'pulse.tick').length, 2)
      } finally {
        gate.resolve()
      }
    },
  )
  test(target + ' a delayed cart change invalidates the old action without any replay', async (t) => {
    const { open, trace, db } = await harness(t, target)
    const gate = Promise.withResolvers(),
      started = Promise.withResolvers()
    let block = false
    const shop = await open('market', 'seoyun', {
      intercept: async ({ action }) => {
        if (action === 'market.read' && block) {
          block = false
          started.resolve()
          await gate.promise
        }
      },
    })
    const peer = await open('market')
    block = true
    try {
      await adjust(peer, 'lemon')
      await started.promise
      const rejected = assert.rejects(adjust(shop, 'sun'), { code: 'STALE_VIEW' })
      gate.resolve()
      await rejected
      assert.equal(http(trace, 'market.adjust').length, 1)
      assert.deepEqual(db().Carts.seoyun.Items, { lemon: 1 })
      assert.equal(row(shop).units, 1)
    } finally {
      gate.resolve()
    }
  })
}

// A basket is private. Only stock and an order's progress are shared with
// other readers of market data who actually need the changed snapshot.
test('another account editing its basket cannot interrupt checkout or reveal basket activity', async (t) => {
  const { open, trace } = await harness(t)
  const mine = await open('market')
  const other = await open('market', 'daon')
  const sibling = await open('market', 'daon')
  await adjust(mine, 'blue')
  await send(mine, 'market.review')
  const initial = mine.getSnapshot()
  const count = () => http(trace, 'market.read').filter((e) => e.actor === 'seoyun').length
  const start = count()
  const order = initial.actions.find((a) => a.action === 'market.order')
  await adjust(other, 'sun')
  await until(sibling, (r) => r.totalKrw === 27000)
  await adjust(other, 'sun', 'remove')
  await until(sibling, (r) => r.units === 0)
  assert.equal(count(), start, 'cross-account cart changes must not hit the private store endpoint')
  assert.equal(mine.getSnapshot(), initial)
  await mine.send(order, {})
  await until(other, (r) => r.products[0].available === 83)
  assert.deepEqual(row(other).orders, [])
})

// Recovery must remain possible after a long outage. The original receipt
// can outlive the 30-order or 24-post presentation window.
test('an old confirmed order still resolves when the account has more than thirty newer orders', async (t) => {
  const { open, trace, db } = await harness(t, 'native', { hub: null })
  const lost = await open('market', 'seoyun', {
    intercept: disconnectAfter(new Set(['market.order', 'market.status'])),
  })
  await adjust(lost, 'lemon')
  await send(lost, 'market.review')
  assert.equal((await send(lost, 'market.order')).code, 'TRANSPORT')
  const original = db().Orders[0].Number
  const live = await open('market')
  for (let i = 0; i < 31; i++) {
    await adjust(live, 'blue')
    await send(live, 'market.review')
    const result = await send(live, 'market.order')
    assert.ok(!result.code)
  }
  assert.equal(row(live).orders.length, 30)
  assert.ok(!row(live).orders.some((o) => o.orderNumber === original))
  const recovered = await send(lost, 'market.status')
  assert.equal(recovered.code, undefined)
  assert.equal(row(lost).subject, original)
  assert.deepEqual(row(lost).orders, row(live).orders)
  assert.equal(http(trace, 'market.order').length, 32)
  assert.equal(db().Orders.length, 32)
})

test('a full UTF-8 feed trims visible lists without tearing post and comment groups', async (t) => {
  const { open, db } = await harness(t, 'native', { hub: null })
  const writer = await open('social')
  for (let i = 0; i < 25; i++) {
    const body = String(i).padStart(2, '0') + '💡'.repeat(238)
    const post = await send(writer, 'social.publish', { sku: 'none', body })
    assert.equal(post.code, undefined)
    const postId = row(writer).subject
    for (let j = 0; j < 5; j++) {
      const result = await send(writer, 'social.comment', { postId, body: j + '🍋'.repeat(119) })
      assert.equal(result.code, undefined)
    }
  }
  const visible = row(writer)
  assert.equal(visible.posts.length, 24)
  assert.equal(visible.comments.length, 96)
  assert.ok(visible.posts.every((p) => p.replyCount === 5))
  assert.ok(visible.comments.every((c) => c.body[0] !== '0' && [...c.body].length === 120))
  assert.equal(db().Posts.length, 28)
  const reader = await open('social', 'daon', { target: 'wasm' })
  assert.equal(row(reader).posts.length, 24)
  assert.equal(row(reader).posts[0].canDelete, false)
  assert.deepEqual(visible.comments, row(reader).comments)
})
