// The deployed Wasm must reject bad envelopes before a page reaches its caller.
// A fresh reply is checked against the original requested range even if another
// command changed the live market in between. No result comes from a JS parser.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { buildModules } from '../../scripts/client/wasm.mjs'
import { wasmCore } from '../../runtime/wasm.mjs'
import { createHost } from '../../runtime/host.mjs'
import { openController } from '../../runtime/bind.mjs'
import { folioHttp } from '../../adapters/folio-http.mjs'
import { historyReader, serveQuery } from '../../client/query-worker.mjs'
import { orderQueries, withQuery } from '../../client/query.mjs'
import { site } from './support.mjs'

const start = performance.now()
const { units } = await buildModules()
const { binding, bytes } = units.find((unit) => unit.binding.id === 'market')
const server = await site()
const action = 'market.history'
const first = { cursor: 'first' }
const rangeId = '0123456789abcdef0123456789abcdef'
const last = { cursor: rangeId + '_F000005_1' }
const entry = {
  orderNumber: 'F000003', stage: 'cancelled', placedAt: 200,
  items: '블루 가든 × 1', quantity: 1, amountKrw: 31000,
}
const sale = { ...last, rangeId, remaining: 1, entries: [entry] }
const fact = (data) => ({ kind: 'fact', api: 1, data })
let owner
const lifetime = new AbortController()
try {
  const dir = join(server.dir, 'site', 'engine')
  const shipped = readFileSync(join(dir, readdirSync(dir).find((name) => /^market-.*\.wasm$/.test(name))))
  assert.ok(shipped.equals(bytes), 'run npm run build before checking shipped Wasm')
  const core = wasmCore(new WebAssembly.Module(shipped))
  assert.throws(() => core.query(action, first), { code: 'NOT_OPEN' })
  const initial = {
    generation: 'test', scope: 'review', profile: binding.profile, wireId: binding.wireId,
  }
  assert.ok(core.exchange({ type: 'open', ...initial }).frame)
  assert.throws(() => core.query(action, first), { code: 'NOT_ALLOWED' })
  assert.throws(() => core.query(action, last, fact(sale)), { code: 'NOT_ALLOWED' })
  core.exchange({ type: 'close' })
  assert.deepEqual(core.exchange({
    type: 'bind', ...initial, module: 'market', lang: 'ko', grants: [],
  }), { error: 'NOT_ALLOWED' })
  assert.throws(() => core.query(action, first), { code: 'NOT_OPEN' })
  const { frame: opened } = core.exchange({
    type: 'bind', ...initial, module: 'market', lang: 'ko', grants: ['customer'],
  })
  const plan = core.query(action, last)
  const { frame: pending } = core.exchange({
    type: 'dispatch', stamp: opened.view.stamp, action: 'market.read', input: {},
  })
  const { frame: revoked } = core.exchange({
    type: 'settle', stamp: pending.view.stamp, ticket: pending.effect.ticket,
    response: { kind: 'failure', code: 'FORBIDDEN' },
  })
  assert.equal(revoked.view.code, 'FORBIDDEN')
  assert.throws(() => core.query(action, first), { code: 'NOT_ALLOWED' })
  assert.throws(() => core.query(action, plan.input, fact(sale)), { code: 'NOT_ALLOWED' })
  core.exchange({ type: 'close' })
  const origin = server.origins.seoyun
  let intercept, nextRead, deny
  let requests = 0
  const perform = folioHttp({
    url: origin, core, headers: { origin }, intercept: (e) => intercept?.(e.action),
  })
  owner = await openController(createHost({ core, perform }), binding, {
    module: 'market', grants: ['customer'], scope: 'review', profile: binding.profile, signal: lifetime.signal,
  })
  const read = historyReader({
    core, origin, signal: lifetime.signal, stop: (code) => lifetime.abort(code),
    async request(url, options) {
      const held = nextRead
      nextRead = undefined
      requests++
      if (deny) options.headers = { ...options.headers, authorization: 'invalid-demo-header' }
      const response = await fetch(url, options)
      if (deny) deny.resolve(response.status)
      return held ? held(response, options.signal) : response
    },
  })
  const worker = {
    postMessage(message, ports) {
      const copy = structuredClone({ message, ports }, { transfer: ports })
      void serveQuery(copy.message, copy.ports[0], read)
    },
  }
  const c = withQuery(owner, orderQueries(worker, lifetime.signal)).controller
  const { orderHistory } = c.query
  function hold(options) {
    const received = Promise.withResolvers(), release = Promise.withResolvers()
    nextRead = async (res, signal) => {
      assert.equal(res.status, 200)
      received.resolve(signal)
      await release.promise
      return res
    }
    const page = orderHistory(undefined, options)
    page.catch(received.reject)
    return { page, arrived: received.promise, release: release.resolve }
  }
  const find = (name) => c.getSnapshot().actions.find((a) => a.action === 'market.' + name)
  await c.send(find('read'))
  const before = c.getSnapshot()
  assert.equal(find('history'), undefined)
  assert.equal(core.planRead(action), null)
  const offset = server.logs().length
  await assert.rejects(c.send({ action, access: 'read' }, first), { code: 'STALE_VIEW' })
  for (const name of ['read', 'status', 'order', 'adjust', 'review', 'cancel', 'back', 'clear']) {
    const other = 'market.' + name
    assert.throws(() => core.query(other, {}), { code: 'NOT_ALLOWED' })
    assert.throws(() => core.query(other, {}, fact(sale)), { code: 'NOT_ALLOWED' })
  }
  for (const input of [
    null, 1, [], {}, { cursor: null }, { cursor: 1 }, { cursor: 'x' }, { ...first, actor: 'daon' },
    { cursor: rangeId + '_F3_1' }, { cursor: rangeId + '_F000005_0' },
    { cursor: rangeId + '_F000005_01' }, { cursor: rangeId + '_F000005_4294967296' },
  ]) assert.throws(() => core.query(action, input), { code: 'INVALID_INPUT' })
  assert.deepEqual(core.query(action, last).input, last)
  assert.deepEqual(core.query(action, last, fact(sale)), { remaining: 1, entries: [entry] })
  const entries = Array.from({ length: 30 }, (_, i) => ({
    ...entry, orderNumber: 'F' + String(63 - i * 2).padStart(6, '0'), stage: 'ordered',
  }))
  const full = { ...first, rangeId, remaining: 31, entries, nextCursor: last.cursor }
  assert.deepEqual(core.query(action, first, fact(full)), { remaining: 31, entries, nextCursor: last.cursor })
  const invalid = (input, data) => {
    assert.throws(() => core.query(action, input, fact(data)), { code: 'INVALID_RESPONSE' })
  }
  for (const bad of [
    { ...sale, cursor: 'first' }, { ...sale, rangeId: 'a'.repeat(32) }, { ...sale, remaining: 2 },
    { ...sale, entries: [] }, { ...sale, nextCursor: last.cursor }, { ...sale, nextCursor: null },
    { ...sale, entries: [{ ...entry, orderNumber: 'F000005' }] },
    { ...sale, entries: [{ ...entry, orderNumber: 'F000007' }] },
    { ...sale, entries: [{ ...entry, orderNumber: 'F000000' }] },
    { ...sale, entries: [{ ...entry, amountKrw: '31000' }] },
    { ...sale, entries: [{ ...entry, amountKrw: 0 }] },
    { ...sale, entries: [{ ...entry, stage: 'delivered' }] },
    { ...sale, entries: [{ ...entry, account: 'daon' }] },
    { ...sale, entries: [{ ...entry, quantity: 0 }] },
  ]) invalid(last, bad)
  for (const bad of [
    { ...first, rangeId, remaining: 31, entries },
    { ...full, entries: [...entries, entry] }, { ...full, entries: entries.toReversed() },
    { ...full, entries: entries.with(1, entries[0]) }, { ...full, entries: entries.slice(1) },
    { ...full, nextCursor: rangeId + '_F000007_1' }, { ...full, nextCursor: rangeId + '_F000005_2' },
    { ...full, nextCursor: 'first' }, { ...full, remaining: 30 },
    { ...full, nextCursor: 'c'.repeat(32) + '_F000005_1' },
  ]) invalid(first, bad)
  assert.deepEqual(server.logs().slice(offset), [])
  assert.strictEqual(c.getSnapshot(), before)
  let updates = 0
  let sharedHistory = 0
  const off = c.subscribe(() => {
    updates++
    if (find('history')) sharedHistory++
  })
  await assert.rejects(orderHistory({ cursor: 'bad' }), { code: 'INVALID_INPUT' })
  await assert.rejects(orderHistory({ ...first, account: 'daon' }), { code: 'INVALID_INPUT' })
  assert.deepEqual(server.logs().slice(offset), [])
  assert.deepEqual(await orderHistory(), { entries: [], remaining: 0 })
  for (const corrupt of [
    (s) => s.replace('"remaining":0', '"remaining":0,"remaining":0'),
    (s) => s.replace('"remaining":0', '"remaining":0.000000000000000000001'),
    (s) => s.replace('"remaining":0', '"remaining":null'),
  ]) {
    nextRead = async (res) => new Response(corrupt(await res.text()))
    await assert.rejects(orderHistory(), { code: 'INVALID_RESPONSE' })
  }
  nextRead = async (res) => {
    await res.body.cancel()
    throw Error('lost GET')
  }
  await assert.rejects(orderHistory(), { code: 'TRANSPORT' })
  await assert.rejects(orderHistory(last), { code: 'STALE_RESOURCE' })
  assert.equal(updates, 0)
  assert.strictEqual(c.getSnapshot(), before)

  // Hold A before the purchase. Review/back and a write all proceed. B sees
  // the committed order before its command response, then A sees its own page.
  const change = { sku: 'blue', direction: 'add' }
  const adjusted = await c.send(find('adjust'), change)
  const review = find('review')
  const a = hold()
  await a.arrived
  assert.strictEqual(find('review'), review)
  assert.ok(c.isCurrent(adjusted))
  const dispatches = server.logs().length
  const reviewed = await c.send(review)
  assert.equal(reviewed.rows[0].totalKrw, 31000)
  assert.equal(reviewed.rows[0].reviewing, true)
  assert.equal((await c.send(find('back'))).rows[0].reviewing, false)
  await c.send(find('review'))
  assert.deepEqual(server.logs().slice(dispatches), [])
  const ordered = Promise.withResolvers(), unblock = Promise.withResolvers()
  intercept = async (name) => {
    if (name === 'market.order') {
      ordered.resolve()
      await unblock.promise
    }
  }
  const write = c.send(find('order'))
  await ordered.promise
  const busy = c.getSnapshot(), count = updates
  assert.ok(busy.busy)
  assert.deepEqual(busy.actions, [])
  // With A still pending we can hold three more real responses. Detach
  // one reader and immediately reuse its place before releasing the POST.
  const cancel = new AbortController()
  const lost = hold({ signal: cancel.signal }), left = hold(), right = hold()
  const [lostSignal, leftSignal, rightSignal] = await Promise.all([lost.arrived, left.arrived, right.arrived])
  const atLimit = requests
  await assert.rejects(orderHistory(), { code: 'BUSY' })
  const overflowHttp = requests - atLimit
  assert.equal(overflowHttp, 0)
  cancel.abort()
  const b = await orderHistory()
  assert.equal(requests, atLimit + 1)
  assert.ok(lostSignal.aborted)
  assert.ok(!leftSignal.aborted && !rightSignal.aborted)
  await assert.rejects(lost.page, { code: 'CANCELLED' })
  right.release()
  assert.deepEqual(await right.page, b)
  const saved = server.db().Orders
  assert.equal(saved.length, 1)
  assert.deepEqual(b, {
    entries: [{ ...entry, orderNumber: saved[0].Number, placedAt: saved[0].At, stage: 'ordered' }],
    remaining: 1,
  })
  assert.strictEqual(c.getSnapshot(), busy)
  assert.equal(updates, count)
  unblock.resolve()
  const receipt = await write
  assert.equal(receipt.code, undefined)
  assert.equal(receipt.rows[0].subject, saved[0].Number)
  const after = c.getSnapshot(), published = updates
  lost.release()
  left.release()
  assert.deepEqual(await left.page, b)
  a.release()
  assert.deepEqual(await a.page, { entries: [], remaining: 0 })
  assert.strictEqual(c.getSnapshot(), after)
  assert.equal(updates, published)
  assert.ok(c.isCurrent(receipt))
  assert.equal(server.logs().filter((r) => r.kind === 'POST' && r.path === '/v1/orders').length, 1)

  // A list can include the committed order while the original result is
  // still unknown. The isolated read must not consume or replace its lookup.
  await c.send(find('adjust'), change)
  await c.send(find('review'))
  intercept = (name) => {
    if (name === 'market.order' || name === 'market.status') throw Error('lost committed reply')
  }
  const unknown = await c.send(find('order'))
  const current = c.getSnapshot(), status = find('status')
  assert.equal(unknown.code, 'TRANSPORT')
  assert.deepEqual(current.actions, [status])
  assert.equal((await orderHistory()).remaining, 2)
  assert.strictEqual(c.getSnapshot(), current)
  assert.ok(c.isCurrent(unknown))
  assert.equal(find('order'), undefined)
  intercept = undefined
  const recovered = await c.send(status)
  assert.equal(recovered.rows[0].subject, server.db().Orders[1].Number)
  assert.equal(server.db().Orders.length, 2)
  assert.equal(server.logs().filter((r) => r.kind === 'POST' && r.path === '/v1/orders').length, 2)
  assert.equal(sharedHistory, 0)
  off()

  // A real refusal from Go invalidates every still-open reader. A cancelled
  // caller keeps its original result and a retained function sends no GET.
  const dismissed = new AbortController()
  const local = hold({ signal: dismissed.signal }), one = hold(), two = hold()
  const signals = await Promise.all([local.arrived, one.arrived, two.arrived])
  dismissed.abort()
  deny = Promise.withResolvers()
  await assert.rejects(orderHistory(), { code: 'FORBIDDEN' })
  assert.equal(await deny.promise, 401)
  assert.equal(lifetime.signal.reason, 'FORBIDDEN')
  assert.ok(signals.every((s) => s.aborted))
  for (const held of [two, one, local]) held.release()
  await assert.rejects(local.page, { code: 'CANCELLED' })
  for (const held of [one, two]) await assert.rejects(held.page, { code: 'FORBIDDEN' })
  const ended = requests
  await assert.rejects(orderHistory(), { code: 'FORBIDDEN' })
  assert.equal(requests, ended)
  assert.equal(server.db().Orders.length, 2)
  console.log(JSON.stringify({
    ok: true, ms: Math.round(performance.now() - start), checked: action,
    independentReplies: [b.remaining, 0], writes: 2, saved: 2, queryNotifications: 0,
    concurrent: 4, overflowHttp, denied: await deny.promise,
  }))
} finally {
  lifetime.abort()
  await owner?.close()
  await server.close()
}
