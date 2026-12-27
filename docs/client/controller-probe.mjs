// Reproduce the interface design questions with the shipped market Wasm and
// a disposable Go DB. Node plays the I/O host. No browser or production data.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { application } from '../../client/engine.mjs'
import { readSession, session, verifyIdentity } from '../../client/session.mjs'
import { nodeLink } from '../../node/live-link.mjs'
import { openApp } from '../../runtime/app.mjs'
import { wasmCore } from '../../runtime/wasm.mjs'
import { buildModules } from '../../scripts/client/wasm.mjs'
import { count, site } from '../../tests/client/support.mjs'

// Expected by market/cases/free and tests/client/acceptance.ko.md.
const amounts = [
  [28000, 3000, 31000],
  [56000, 0, 56000],
]
const { units } = await buildModules()
const registry = Object.fromEntries(units.map((unit) => [unit.binding.id, unit]))
async function openShop(go) {
  const origin = go.origins.seoyun
  const dir = join(go.dir, 'site', 'engine')
  const files = readdirSync(dir).filter((name) => /^market-.*\.wasm$/.test(name))
  assert.equal(files.length, 1)
  const bytes = readFileSync(join(dir, files[0]))
  assert.ok(bytes.equals(registry.market.bytes), 'Rebuild with npm run build')
  const core = wasmCore(new WebAssembly.Module(bytes))
  const io = {
    request: (url, init) => fetch(new URL(url, origin), { ...init, headers: { ...init.headers, origin } }),
    connect: (config, handlers) =>
      nodeLink(
        { ...config, url: new URL(config.url, origin).href, headers: { origin } },
        {
          ...handlers,
          packet: (raw, id) => (raw === ':alive' ? handlers.alive() : handlers.packet(raw, id)),
        },
      ),
  }
  const life = new AbortController()
  const identify = async (signal) => session(core, await readSession(io, signal), origin, registry).identity
  const identity = await identify(life.signal)
  const open = application({
    origin,
    identity,
    io,
    notify() {},
    authorize: async (signal) => verifyIdentity(identity, await identify(signal)),
  })
  return openApp(
    {
      shop: (signal) =>
        open({
          key: 'shop',
          core,
          binding: registry.market.binding,
          signal,
          transport: 'ws',
          stop: (reason) => life.abort(reason),
        }),
    },
    { signal: life.signal },
  )
}

// A complete, recent view can still be insufficient for an all-orders reader.
// Cross the explicit 30-order display bound, then read from a fresh instance.
async function historyBoundary(go) {
  let owner = await openShop(go)
  try {
    const c = owner.controller
    const send = async (name, input) => {
      const current = c.getSnapshot().shop.actions.find((a) => a.action === name)
      assert.ok(current, name)
      const result = await c.send(current, input)
      assert.equal(result.code, undefined)
      return result.rows[0].subject
    }
    const subjects = []
    for (let n = 0; n < 31; n++) {
      // The first cart still holds two prints from the preceding experiment.
      if (n) await send('market.adjust', { sku: 'blue', direction: 'add' })
      await send('market.review')
      subjects.push(await send('market.order'))
    }
    const committed = go.db().Orders.map((o) => o.Number)
    assert.equal(new Set(committed).size, 31)
    assert.deepEqual(subjects, committed)
    await owner.close()
    owner = await openShop(go)
    const recent = owner.controller.getSnapshot().shop.rows[0].orders.map((o) => o.orderNumber)
    assert.deepEqual(recent, committed.slice(-30).reverse())
    return { stored: committed.length, receipts: subjects.length, freshView: recent.length }
  } finally {
    await owner.close()
  }
}

const go = await site()
let app
try {
  app = await openShop(go)
  const c = app.controller
  const row = (s) => s.shop?.rows[0]
  const total = c.select((s) => row(s)?.totalKrw)
  const offer = (action) => c.getSnapshot().shop.actions.find((a) => a.action === action)
  const add = () => c.send(offer('market.adjust'), { sku: 'blue', direction: 'add' })
  const mark = go.logs().length
  const observed = []
  const stop = total.watch((n) => observed.push(n))
  const slow = total.changes()
  const first = (await slow.next()).value
  assert.equal(first, 0)
  for (let n = 0; n < 100; n++) assert.equal(total.getSnapshot(), 0)
  assert.deepEqual(observed, [0])
  const readIO = count(go.logs().slice(mark))
  assert.deepEqual(readIO, { http: 0, ws: 0 })
  // An explicit read changes the shared view even if the amount stays zero.
  const refreshStates = []
  const beforeRead = offer('market.read')
  const untrack = c.select((s) => s.shop?.busy).watch((v) => refreshStates.push(v))
  await c.send(beforeRead)
  untrack()
  const readReissued = beforeRead !== offer('market.read')
  assert.deepEqual(observed, [0])
  assert.equal(total.getSnapshot(), 0)
  await add()
  const before = go.logs().length
  const oldReview = offer('market.review')
  const versions = []
  const sample = () => {
    const { sequence, reviewing, totalKrw } = row(c.getSnapshot())
    versions.push([sequence, reviewing, totalKrw, !!offer('market.order')])
  }
  sample()
  const review = c.send(oldReview)
  assert.ok(review instanceof Promise)
  const receipt = await review
  sample()
  await c.send(offer('market.back'))
  sample()
  assert.deepEqual(
    versions.map((v) => v.slice(1)),
    [
      [false, 31000, false],
      [true, 31000, true],
      [false, 31000, false],
    ],
  )
  assert.deepEqual(observed, [0, 31000])
  await assert.rejects(c.send(oldReview), { code: 'STALE_VIEW' })
  const localIO = count(go.logs().slice(before))
  assert.deepEqual(localIO, { http: 0, ws: 0 })

  // Counterexamples only. The UI should never recompute totals or perform
  // an unguarded async render. Record any bad values without requiring them.
  const split = [],
    together = [],
    delayed = []
  let subtotal, freight
  const joinFields = () => {
    if (subtotal !== undefined && freight !== undefined) split.push(subtotal + freight)
  }
  const offA = c
    .select((s) => row(s)?.subtotalKrw)
    .watch((v) => {
      subtotal = v
      joinFields()
    })
  const offB = c
    .select((s) => row(s)?.shippingKrw)
    .watch((v) => {
      freight = v
      joinFields()
    })
  const offRow = c.select(row).watch((v) => {
    if (!v) return
    const tuple = [v.subtotalKrw, v.shippingKrw, v.totalKrw]
    if (!together.at(-1)?.every((n, i) => n === tuple[i])) together.push(tuple)
  })
  const gate = Promise.withResolvers()
  const pending = []
  const detach = total.watch((v) => {
    const job = (async () => {
      if (v === 31000) await gate.promise
      delayed.push(v ?? 'cleared')
    })()
    pending.push(job)
    return job
  })
  await add()
  const last = (await slow.next()).value
  await slow.return()
  assert.deepEqual([first, last], [0, 56000])
  assert.deepEqual(observed, [0, 31000, 56000])
  assert.equal(receipt.rows[0].totalKrw, 31000)
  assert.equal(c.isCurrent(receipt), false)
  assert.equal(go.db().Carts.seoyun.Items.blue, 2)
  assert.deepEqual(together, amounts)
  for (const off of [offA, offB, offRow, stop]) off()
  await app.close()
  gate.resolve()
  await Promise.all(pending)
  detach()
  assert.equal(total.getSnapshot(), undefined)
  const history = await historyBoundary(go)
  console.log(
    JSON.stringify(
      {
        host: 'node+wasm+go',
        readIO,
        localIO,
        refreshStates,
        readReissued,
        versions,
        stale: 'STALE_VIEW',
        history,
        watch: observed,
        slowReader: [first, last],
        together,
        unsafeConsumers: { split, delayed },
      },
      null,
      2,
    ),
  )
} finally {
  await app?.close()
  await go.close()
}
