// Optional real-room measurement. First exercise the shipped Worker as a
// control. Only the second run counts incoming text and local work.
// No UI action during a quiet interval may create a read, write or link.
// One peer cart edit needs one room read, including with zero readers.
// First React and Vue totals after remount must both be 56,000 KRW.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'
import { amount, browserTest, click, names, suite, until } from './support.mjs'

// Runs only in the copied /room Worker. Keep counters and the last total,
// never packet contents, customer data, capabilities or request bodies.
function install() {
  self.addEventListener('message', ({ data }) => {
    if (data?.screen !== 'room') return
    const encoder = new TextEncoder()
    const bytes = (text) => encoder.encode(text).byteLength
    const counts = {
      ws: 0, sse: 0, changes: 0, changesBytes: 0, alive: 0, aliveBytes: 0,
      samples: 0, sampleBytes: 0, buckets: 0, views: 0, viewBytes: 0,
      pings: 0, pingBytes: 0, exchange: 0, decode: 0, plan_read: 0, query: 0, errors: 0,
    }
    let total, totalAt
    self.idleReading = () => ({ at: performance.now(), counts: { ...counts }, total, totalAt })

    // Add passive message listeners to the actual browser transports.
    for (const [name, kind] of [['WebSocket', 'ws'], ['EventSource', 'sse']]) {
      const Native = self[name]
      self[name] = class extends Native {
        constructor(...args) {
          super(...args)
          counts[kind]++
          this.addEventListener('message', ({ data }) => {
            if (data === ':alive') {
              counts.alive++
              counts.aliveBytes += bytes(data)
            } else if (kind === 'ws') {
              counts.changes++
              counts.changesBytes += bytes(data)
            } else {
              counts.samples++
              counts.sampleBytes += bytes(data)
              counts.buckets += JSON.parse(data).samples.length
            }
          })
        }
      }
    }
    // The original Wasm entry points receive exactly the original arguments.
    // Count invocations, not CPU time. Do not touch linear memory or results.
    self.WebAssembly.Instance = class extends WebAssembly.Instance {
      constructor(...args) {
        super(...args)
        const table = { ...this.exports }
        for (const name of ['exchange', 'decode', 'plan_read', 'query']) {
          const invoke = table[name]
          if (!invoke) continue
          table[name] = (...args) => {
            counts[name]++
            return invoke(...args)
          }
        }
        Object.defineProperty(this, 'exports', { value: table })
      }
    }
    // Observe only after the real port has accepted each packet.
    const post = MessagePort.prototype.postMessage
    MessagePort.prototype.postMessage = function (...args) {
      const result = Reflect.apply(post, this, args)
      if (typeof args[0] !== 'string') return result
      try {
        const { kind, view } = JSON.parse(args[0])
        if (kind === 'ping') {
          counts.pings++
          counts.pingBytes += bytes(args[0])
        }
        if (kind === 'view') {
          counts.views++
          counts.viewBytes += bytes(args[0])
          const price = view.rows[0]?.totalKrw
          if (!view.busy && price !== undefined && total !== price) {
            total = price
            totalAt = performance.now()
          }
        }
      } catch {
        // A probe error must fail this test without changing postMessage.
        counts.errors++
      }
      return result
    }
  }, { once: true })
}
function prepare(dir) {
  const path = join(dir, 'site/assets/worker.js')
  const code = '(' + install.toString() + ')();\n' + readFileSync(path, 'utf8')
  writeFileSync(path, code)
  writeFileSync(path + '.gz', gzipSync(code))
}

const delta = (a, b) => Object.fromEntries(Object.keys(a).map((k) => [k, b[k] - a[k]]))
const round = (value) => Math.round(value * 100) / 100
function measured(start, end, quiet) {
  const counts = delta(start.counts, end.counts)
  const ms = end.at - start.at
  assert.equal(counts.ws + counts.sse, 0)
  assert.equal(counts.buckets, counts.samples * 60)
  assert.equal(counts.aliveBytes, counts.alive * 6)
  const result = { ms: round(ms), ...counts, totalKrw: end.total }
  // Do not extrapolate a short click or layout transition to a byte rate.
  if (!quiet) return result
  assert.ok(counts.samples && counts.views && counts.exchange && counts.decode)
  assert.equal(counts.plan_read + counts.query, 0)
  const perSecond = (n) => round(n * 1000 / ms)
  return {
    ...result,
    sampleFramesPerSecond: perSecond(counts.samples),
    bucketsPerSecond: perSecond(counts.buckets),
    sampleBytesPerSecond: perSecond(counts.sampleBytes),
    viewBytesPerSecond: perSecond(counts.viewBytes),
  }
}

async function exercise({ create, db, logs }, meter) {
  const room = await create('seoyun', 'room')
  const peer = await create('seoyun', 'shop')
  const worker = room.workers()[0]
  const read = () => worker.evaluate(() => self.idleReading())
  const io = () => room.locator('#kkwari-monitor dd').evaluateAll((cells) =>
    Object.fromEntries(cells.map((cell) => [cell.dataset.counter, Number(cell.textContent)])))
  const attach = async (value, count) => {
    await room.getByLabel('라이브 룸 화면', { exact: true }).selectOption(value)
    await room.getByText('화면 구독 ' + count + '개', { exact: true }).waitFor()
  }
  const summary = (price) => room.locator('[data-summary] [data-cart="' + price + '"]').waitFor()
  await attach('both', 4)
  await summary(0)
  const api = () => logs().filter((r) => r.path.startsWith('/v1/')).map((r) => r.kind + ' ' + r.path)
  const initial = await io()
  assert.deepEqual(initial, { http: 3, open: 2, command: 0, ws: 0 })
  const initialCalls = api().sort()
  const shopCalls = ['GET /v1/session', 'GET /v1/store', 'GET /v1/changes/socket']
  assert.deepEqual(initialCalls, [...shopCalls, ...shopCalls, 'GET /v1/feed', 'GET /v1/live/stream'].sort())
  if (meter) {
    const { counts, total } = await read()
    assert.deepEqual([counts.ws, counts.sse, total], [1, 1, 0])
  }
  // The opening reads may overlap. Each later refresh must follow its
  // peer write in the server's request log, even with no attached UI.
  const edit = ['PUT /v1/cart', 'GET /v1/store']
  const proof = { initial, initialCalls, observers: [4, 0, 4], calls: {} }
  const measurements = {}
  async function step(name, work, price) {
    const offset = api().length
    const before = await io()
    const start = meter && await read()
    await work()
    if (price) {
      await until(async () => (await io()).http === before.http + 1, 'one room refresh')
      await until(() => api().slice(offset).includes('GET /v1/store'), 'one audited cart read')
      if (meter) await until(async () => (await read()).total === price, 'Worker published ' + price)
    }
    const after = meter && await read()
    const calls = delta(before, await io())
    assert.deepEqual(calls, { http: price ? 1 : 0, command: 0, ws: 0, open: 0 }, name)
    const audited = api().slice(offset)
    assert.deepEqual(audited, price ? edit : [], name)
    proof.calls[name] = { room: calls, bothTabs: audited }
    if (meter) {
      const quiet = ['attached', 'detached', 'reattached'].includes(name)
      const stats = measured(start, after, quiet)
      measurements[name] = stats
      assert.equal(stats.changes, price ? 1 : 0, name)
      if (price) {
        assert.ok(stats.changesBytes > 0 && start.total !== price && after.total === price)
        stats.cartReachedWorkerPortMs = round(after.totalAt - start.at)
      }
    }
  }
  await step('attached', () => wait(2200))
  await step('one', async () => {
    await click(peer, '블루 가든 담기')
    await Promise.all([amount(peer, 31000), amount(room, 31000), summary(31000)])
  }, 31000)
  await step('detach', () => attach('off', 0))
  assert.equal(await room.locator('[data-part],[data-summary],[data-revision]').count(), 0)
  await step('two', async () => {
    await click(peer, '블루 가든 한 장 더하기')
    await amount(peer, 56000)
  }, 56000)
  // Span the real eight-second keepalive without advancing a fake clock.
  await step('detached', () => wait(8500))
  await room.getByText('화면 구독 0개', { exact: true }).waitFor()
  if (meter) assert.ok(measurements.detached.alive > 0)
  await room.evaluate(() => {
    const first = {}
    self.initialTotals = first
    const observer = new MutationObserver(() => {
      const main = document.querySelector('[data-part="shop"] [data-total]')
      const summary = document.querySelector('[data-summary] [data-cart]')
      if (main) first.react ??= Number(main.dataset.total)
      if (summary) first.vue ??= Number(summary.dataset.cart)
      if (main && summary) observer.disconnect()
    })
    observer.observe(document.body, { childList: true, subtree: true, attributes: true })
  })
  await step('reattach', async () => {
    await attach('both', 4)
    await Promise.all([amount(room, 56000), summary(56000)])
  })
  proof.first = await room.evaluate(() => self.initialTotals)
  assert.deepEqual(proof.first, { react: 56000, vue: 56000 })
  await step('reattached', () => wait(2200))
  assert.equal(room.workers()[0], worker)
  assert.deepEqual(api().slice(initialCalls.length), [...edit, ...edit])
  if (meter) {
    const { counts } = await read()
    assert.deepEqual([counts.ws, counts.sse, counts.errors], [1, 1, 0])
  }
  proof.quantity = db().Carts.seoyun.Items.blue
  proof.orders = db().Orders?.length ?? 0
  assert.deepEqual([proof.quantity, proof.orders], [2, 0])
  return { proof, measurements }
}

const controls = new Map()
for (const name of names) {
  const control = await browserTest(name, (ctx) => exercise(ctx, false))
  controls.set(name, control.proof)
}
await suite(async (ctx) => {
  const result = await exercise(ctx, true)
  assert.deepEqual(result.proof, controls.get(ctx.name))
  return { ...result, matchesUnmodifiedWorker: true }
}, { prepare })
