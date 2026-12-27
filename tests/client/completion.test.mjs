// Keep the command result separate from the replaceable row. Only the
// issuing task can relate a later check to a particular lost receipt.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as turn } from 'node:timers/promises'
import { channel, compose, remoteChannel } from '../../runtime/controller.mjs'
import { openRealtime } from '../../adapters/realtime.mjs'
import { confirmed, recoveryFor, trackReceipts } from '../../adapters/recovery.mjs'

const write = () => ({ action: 'market.adjust', access: 'write' })
const check = () => ({ action: 'market.status', access: 'read', inputSchema: { required: [] } })
const cart = (totalKrw, code, actions = [write()]) => ({
  protocol: 'relay.view/1',
  lang: 'ko',
  revision: 'cart.' + totalKrw,
  rows: [{ totalKrw }],
  columns: [],
  busy: false,
  actions,
  ...(code ? { code } : {}),
})
const unknown = () => cart(0, 'TRANSPORT', [check()])
const guidance = recoveryFor(['market.status'])
const add = { sku: 'blue', direction: 'add' }
const offer = (c) => c.getSnapshot().actions[0]

function task(create = remoteChannel) {
  const calls = []
  const owner = create(cart(0), (msg) => {
    const response = Promise.withResolvers()
    calls.push({ msg, ...response })
    return response.promise
  })
  const tracked = trackReceipts({ ...owner, close: () => owner.end() }, guidance)
  function finish(result) {
    owner.update(result)
    calls.at(-1).resolve(result)
  }
  return { ...tracked, finish, calls }
}

for (const [name, create] of [['remote', remoteChannel], ['local', channel]]) {
  test(name + ' task and app agree about identical, changed and forged submissions', async () => {
    const shop = task(create), peer = task(create)
    const app = compose({ shop: shop.controller })
    const action = offer(shop.controller)
    const input = { ...add }
    const first = app.controller.send(action, input)
    input.sku = 'coast'
    assert.deepEqual(shop.calls[0].msg.input, add)
    for (const c of [app.controller, shop.controller]) {
      await assert.rejects(c.send(action, { direction: 'add', sku: 'blue' }), { code: 'BUSY' })
      await assert.rejects(c.send(action, input), { code: 'STALE_VIEW' })
      await assert.rejects(c.send({ ...action }, add), { code: 'STALE_VIEW' })
      await assert.rejects(c.send(offer(peer.controller), add), { code: 'STALE_VIEW' })
    }
    assert.equal(shop.calls.length, 1)
    assert.equal(peer.calls.length, 0)
    shop.finish(cart(31000))
    const receipt = await first
    assert.equal(receipt.rows[0].totalKrw, 31000)
    assert.ok(app.controller.isCurrent(receipt))
    for (const c of [app.controller, shop.controller]) {
      await assert.rejects(c.send(action, add), { code: 'STALE_VIEW' })
    }
    app.close()
    shop.close()
    peer.close()
  })
}

test('a synchronous double click during lock is rejected even with no other observers', async () => {
  const shop = task()
  const app = compose({ shop: shop.controller })
  const action = offer(shop.controller)
  const form = () => {
    const data = new FormData()
    data.set('sku', 'blue')
    return data
  }
  let repeated
  const off = app.controller.watch((view) => {
    if (view.shop?.busy && !repeated)
      repeated = assert.rejects(app.controller.send(action, form()), { code: 'BUSY' })
  })
  const first = shop.controller.send(action, form())
  off()
  assert.ok(repeated)
  await repeated
  await assert.rejects(app.controller.send(action, { sku: 'blue' }), { code: 'STALE_VIEW' })
  const done = cart(31000)
  shop.update(done)
  shop.update(cart(56000))
  assert.deepEqual(shop.controller.getSnapshot().actions, [])
  await assert.rejects(app.controller.send(action, form()), { code: 'BUSY' })
  shop.calls[0].resolve(done)
  const receipt = await first
  assert.equal(receipt.rows[0].totalKrw, 31000)
  assert.equal(await confirmed(receipt), true)
  assert.equal(app.controller.isCurrent(receipt), false)
  assert.equal(app.controller.getSnapshot().shop.rows[0].totalKrw, 56000)
  assert.equal(app.controller.getSnapshot().shop.actions[0], offer(shop.controller))
  await assert.rejects(app.controller.send(receipt.actions[0], add), { code: 'STALE_VIEW' })
  assert.equal(shop.calls.length, 1)
  app.close()
  shop.close()
})

test('no readers, repeated lost checks, other owner and a late check from a different screen', async () => {
  const shop = task(), peer = task()
  const app = compose({ shop: shop.controller, peer: peer.controller })
  const c = app.controller
  const form = new AbortController()
  const send = c.send(offer(shop.controller), add)
  const other = peer.controller.send(offer(peer.controller), add)
  shop.finish(unknown())
  peer.finish(unknown())
  const original = await send
  const also = await other
  const results = []
  const waiting = confirmed(original).then((x) => results.push(x))
  const detached = confirmed(original, form.signal)
  form.abort()
  assert.equal(await detached, false)
  const different = c.send(offer(peer.controller))
  peer.finish(cart(31000))
  await different
  assert.equal(await confirmed(also), true)
  const retry = c.send(offer(shop.controller))
  shop.finish(unknown())
  assert.equal((await retry).code, 'TRANSPORT')
  await turn()
  assert.deepEqual(results, [])
  const checkFromNewScreen = c.send(guidance(c.getSnapshot().shop).retry)
  shop.finish(cart(31000))
  const accepted = await checkFromNewScreen
  await waiting
  assert.deepEqual(results, [true])
  assert.equal(original.code, 'TRANSPORT')
  assert.equal(c.isCurrent(original), false)
  assert.equal(c.isCurrent(accepted), true)
  assert.deepEqual(shop.calls.map((r) => r.msg.action), ['market.adjust', 'market.status', 'market.status'])
  app.close()
  assert.equal(shop.observers() + peer.observers(), 0)
  shop.close()
  peer.close()
})

for (const reason of ['FORBIDDEN', 'EXPIRED', 'CLOSED', 'RECONNECTING']) {
  test(reason + ' settles pending feedback without a UI signal or a late positive confirmation', async () => {
    const shop = task(), c = shop.controller
    const writeCall = c.send(offer(c), add)
    shop.finish(unknown())
    const original = await writeCall
    const results = []
    void confirmed(original).then((ok) => results.push(ok))
    assert.equal(shop.observers(), 0)
    const late = c.send(offer(c)).catch((e) => e.code)
    if (reason === 'RECONNECTING') shop.reset()
    else shop.end(reason)
    await turn()
    assert.deepEqual(results, [false])
    if (reason === 'RECONNECTING') shop.update(cart(0))
    shop.calls[1].resolve(cart(31000))
    assert.equal(typeof await late, 'string')
    assert.equal(await confirmed(original), false)
    assert.equal(shop.calls.length, 2)
    assert.equal(shop.observers(), 0)
    shop.close()
  })
}

test('a rejected write without a verified receipt stays RESULT_UNKNOWN across composition', async (t) => {
  let link
  const calls = []
  const task = await openRealtime({
    retries: 0,
    connect(sink) {
      link = sink
      sink.packet(JSON.stringify({ protocol: 'relay.stream/2', id: 'shop', kind: 'view', seq: 1, view: cart(0) }))
      return (raw) => calls.push(JSON.parse(raw).action)
    },
  })
  const owner = trackReceipts(task, guidance)
  const app = compose({ shop: owner.controller })
  t.after(() => { app.close(); owner.close() })
  const first = app.controller.send(offer(owner.controller), add)
  link.disconnect()
  await assert.rejects(first, { code: 'RESULT_UNKNOWN' })
  assert.deepEqual(calls, ['market.adjust'])
  assert.deepEqual(app.controller.getSnapshot().shop.actions, [])
})

test('the feedback adapter preserves the owner’s denial when its outer signal closes too', async () => {
  const life = new AbortController()
  const shop = remoteChannel(cart(0))
  const owner = trackReceipts({ ...shop, close: () => shop.end() }, guidance, life.signal)
  const action = offer(owner.controller)
  shop.end('FORBIDDEN')
  life.abort()
  await assert.rejects(owner.controller.send(action, add), { code: 'FORBIDDEN' })
})
