// Execute the exact Worker composition and compiled Rust modules without
// a browser. These adapters supply Node I/O to the same Go process only.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { site, until, count } from './support.mjs'
import { prices } from './expect.mjs'
import { readSession, session, verifyIdentity } from '../../client/session.mjs'
import { application, tasks } from '../../client/engine.mjs'
import { nodeLink } from '../../node/live-link.mjs'
import { wasmCore } from '../../runtime/wasm.mjs'
import { buildModules } from '../../scripts/client/wasm.mjs'
import { openApp } from '../../runtime/app.mjs'

const started = performance.now()
const { units } = await buildModules()
const registry = Object.fromEntries(units.map((u) => [u.binding.id, u]))
const server = await site()
const loaded = new Map()
const cores = []
const life = new AbortController()
const origin = server.origins.seoyun
let identity, bootCore
const control = []
function bundle(id) {
  if (loaded.has(id)) return loaded.get(id)
  const { bytes, binding } = units.find((x) => x.binding.id === id)
  const engine = join(server.dir, 'site', 'engine')
  const names = readdirSync(engine).filter((k) => k.startsWith(id + '-') && k.endsWith('.wasm'))
  assert.equal(names.length, 1)
  const shipped = readFileSync(join(engine, names[0]))
  assert.ok(shipped.equals(bytes), 'run npm run build to update ' + id)
  const entry = { binding, compiled: new WebAssembly.Module(shipped) }
  loaded.set(id, entry)
  return entry
}
const get = (key) => {
  const { binding, compiled } = bundle(tasks[key])
  const useSeed = bootCore && binding.id === 'market'
  const core = useSeed ? bootCore : wasmCore(compiled)
  if (useSeed) bootCore = undefined
  cores.push({ id: binding.id, core })
  return { core, binding, key }
}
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
const client = () =>
  application({
    origin,
    identity,
    io,
    authorize: async (signal) =>
      verifyIdentity(
        identity,
        session(cores[0].core, await readSession(io, signal), origin, registry).identity,
      ),
    notify: (e) => control.push(e.status),
  })
const row = (c) => c.getSnapshot().rows[0]
const find = (c, id) => c.getSnapshot().actions.find((a) => a.action === id)
const send = (c, id, input = {}) => c.send(find(c, id), input)
const change = { sku: 'blue', direction: 'add' }
const owners = []
async function launch(open, key, transport, signal) {
  const options = get(key)
  const owner = await open({ ...options, transport, signal, stop: (code) => life.abort(code) })
  owners.push(owner)
  return owner
}
let main
try {
  bootCore = wasmCore(bundle('market').compiled)
  identity = session(bootCore, await readSession(io, life.signal), origin, registry).identity
  const open = client()
  main = await openApp(
    Object.fromEntries(
      ['shop', 'feed', 'live'].map((k) => [
        k,
        (signal) => launch(open, k, k === 'live' ? 'sse' : 'ws', signal),
      ]),
    ),
    { signal: life.signal },
  )
  const { controller: c } = main
  const scopes = Object.fromEntries(['shop', 'feed', 'live'].map((k) => [k, c.select((v) => v[k])]))
  const { shop, feed, live } = scopes
  const peer = (await launch(client(), 'shop', 'sse', life.signal)).controller
  const cold = Math.round(performance.now() - started)
  const market = cores.find((x) => x.id === 'market').core
  const pulse = cores.find((x) => x.id === 'pulse').core
  // The command is empty but the planned request depends on the Rust
  // workflow. A preview must leave the live phase and its offers untouched.
  const ready = live.getSnapshot()
  const tick = { action: 'pulse.tick', input: { minutes: 1 } }
  assert.equal(pulse.planRead('pulse.tick'), null)
  assert.deepEqual(pulse.planEffect('pulse.tick'), tick)
  assert.deepEqual(pulse.planEffect('pulse.tick'), tick)
  assert.equal(pulse.planEffect('pulse.read'), null)
  assert.equal(pulse.planEffect('pulse.pause'), null)
  assert.equal(live.getSnapshot(), ready)
  assert.equal(market.planRead('market.read'), 'market.read')
  assert.deepEqual(market.planEffect('market.read'), { action: 'market.read', input: {} })
  for (const action of [
    'market.order',
    'market.status',
    'market.review',
    'social.read',
    1,
    false,
    { 'market.read': null },
    ['market.read'],
  ]) {
    assert.equal(market.planRead(action), null)
    assert.equal(market.planEffect(action), null)
  }
  assert.equal(find(shop, 'market.order'), undefined)
  const mark = server.logs().length
  const old = find(shop, 'market.adjust')
  assert.ok(Object.isFrozen(old))
  await assert.rejects(c.send(old, { sku: 'blue', direction: 1 }), { code: 'INVALID_INPUT' })
  await assert.rejects(c.send(old, { sku: 'blue', direction: 'add', quantity: '2' }), {
    code: 'INVALID_INPUT',
  })
  await assert.rejects(c.send({ ...old }, change), { code: 'STALE_VIEW' })
  await assert.rejects(c.send(find(feed, 'social.sort'), { popular: 'false' }), { code: 'INVALID_INPUT' })
  assert.deepEqual(server.logs().slice(mark), [])
  const b = performance.now()
  const first = c.send(old, change)
  await assert.rejects(c.send(old, change), { code: 'BUSY' })
  const added = await first
  assert.equal(added.rows[0].totalKrw, prices.one)
  await until(() => row(peer).totalKrw === prices.one, 'peer caught up with no mounted UI')
  await assert.rejects(c.send(old, change), { code: 'STALE_VIEW' })
  const bytes = server.logs().length
  const visible = []
  const stop = c.select((v) => v.shop.rows[0]?.reviewing).watch((v) => visible.push(v))
  const local = performance.now()
  for (let n = 0; n < 20; n++) {
    await c.send(find(shop, 'market.review'))
    assert.ok(find(shop, 'market.order'))
    await c.send(find(shop, 'market.back'))
    assert.equal(find(shop, 'market.order'), undefined)
  }
  const roundtripMs = performance.now() - local
  stop()
  assert.equal(visible.filter((x) => x).length, 20)
  await c.send(find(feed, 'social.sort'), { popular: true })
  await c.send(find(live, 'pulse.pause'))
  assert.equal(pulse.planEffect('pulse.tick'), null)
  assert.deepEqual(pulse.planEffect('pulse.resume'), { action: 'pulse.resume', input: { minutes: 1 } })
  assert.ok(row(live).paused && row(feed).popular)
  const reviewing = await c.send(find(shop, 'market.review'))
  const oldOrder = find(shop, 'market.order')
  const noIO = count(server.logs().slice(bytes))
  assert.deepEqual(noIO, { http: 0, ws: 0 })
  await send(peer, 'market.adjust', change)
  await until(() => row(shop).totalKrw === prices.two && !row(shop).reviewing, 'review invalidated')
  assert.equal(reviewing.rows[0].totalKrw, prices.one, 'receipt did not change')
  assert.equal(c.isCurrent(reviewing), false)
  await assert.rejects(c.send(oldOrder), { code: 'STALE_VIEW' })
  const latest = shop.changes()
  const initial = (await latest.next()).value
  assert.strictEqual(initial, shop.getSnapshot())
  await latest.return()
  await c.send(find(shop, 'market.review'))
  const ordered = await c.send(find(shop, 'market.order'))
  assert.equal(ordered.code, undefined)
  assert.equal(server.db().Orders.length, 1)
  assert.equal(server.db().Orders[0].Amount, prices.two)
  await c.send(find(live, 'pulse.resume'))
  await until(() => row(live).revenueKrw === prices.two, 'same engine saw committed order')
  const ballot = await launch(client(), 'vote', 'ws', life.signal)
  const a = ballot.controller
  const b2 = (await launch(client(), 'vote', 'sse', life.signal)).controller
  await send(a, 'gallery.cast', { sku: 'blue' })
  await until(() => row(b2).choice === 'blue', 'WS to SSE')
  await send(b2, 'gallery.cast', { sku: 'coast' })
  await until(() => row(a).choice === 'coast', 'SSE to WS')
  assert.equal(server.gallery().Receipts.length, 2)
  assert.equal(row(a).total, 1)
  const current = a.getSnapshot()
  const offset = server.logs().length
  await ballot.switchTransport('sse')
  await ballot.switchTransport('ws')
  assert.strictEqual(a.getSnapshot(), current, 'an identical transport handoff is not an engine event')
  assert.deepEqual(
    server
      .logs()
      .slice(offset)
      .map((x) => [x.kind, x.path]),
    [
      ['GET', '/v1/session'],
      ['GET', '/v1/gallery/stream'],
      ['GET', '/v1/session'],
      ['GET', '/v1/gallery/socket'],
    ],
  )
  assert.ok(!control.includes('retry'))
  assert.ok(!life.signal.aborted)
  console.log(
    JSON.stringify({
      ok: true,
      engines: [...loaded.keys()].sort(),
      browser: false,
      loadMs: cold,
      testMs: Math.round(performance.now() - b),
      totalMs: Math.round(performance.now() - started),
      localCommands: 43,
      localIO: noIO,
      meanLocalMs: Math.round((roundtripMs * 1000) / 40) / 1000,
      order: server.db().Orders[0].Amount,
      ballots: server.gallery().Receipts.length,
      identicalSwitches: 2,
      typedFailures: 3,
      staleOffers: 3,
    }),
  )
} finally {
  life.abort()
  await main?.close()
  await Promise.allSettled(owners.map((o) => o.close()))
  await server.close()
}
