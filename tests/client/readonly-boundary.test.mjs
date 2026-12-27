// Independent criteria. A normal selection keeps the same protected graph.
// A getter is never a data field, including at a hidden key or the then check.
// A disconnect or denial must discard even frames retained by other readers.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as turn } from 'node:timers/promises'
import { channel, compose, remoteChannel } from '../../runtime/controller.mjs'

const cart = (totalKrw = 31000) => ({
  protocol: 'relay.view/1', lang: 'ko', revision: String(totalKrw),
  rows: [{ totalKrw }], columns: [], busy: false,
  actions: [{ action: 'market.adjust', access: 'write' }],
})
const extra = Symbol('nested')

test('hidden and symbol data fields protect shared descendants, including arrays and cycles', async () => {
  const first = cart()
  const nested = { values: [{ totalKrw: 31000 }] }
  Object.defineProperty(first.rows[0], 'extra', { value: nested })
  Object.defineProperty(nested.values, extra, { value: { parent: nested } })
  const shop = remoteChannel(Object.freeze(first))
  const c = shop.controller
  const selected = c.select((v) => {
    const result = { then: 1, [extra]: { items: [v.rows[0].extra] } }
    return Object.freeze(Object.defineProperty(result, 'hidden', { value: { amount: 31000 } }))
  })
  const view = selected.getSnapshot()
  assert.equal(view, selected.getServerSnapshot())
  assert.equal(view.then, 1)
  assert.equal(view.hidden.amount, 31000)
  assert.equal(view[extra].items[0], nested)
  assert.equal(nested.values[extra].parent, nested)
  assert.throws(() => { nested.values[0].totalKrw = 100 }, TypeError)
  assert.throws(() => { nested.values[extra].parent = null }, TypeError)
  assert.throws(() => view[extra].items.pop(), TypeError)
  assert.throws(() => { view.hidden.amount = 100 }, TypeError)
  const stream = selected.changes()
  assert.equal((await stream.next()).value, view)
  await stream.return()
  shop.end()
})

for (const [name, make] of [
  ['hidden then', (field) => Object.defineProperty({}, 'then', field)],
  ['nested symbol', (field) => ({ child: Object.defineProperty({}, extra, field) })],
  ['hidden array key', (field) => Object.defineProperty([], 'amount', field)],
  ['inherited then', (field) => Object.create(Object.defineProperty({}, 'then', field))],
]) {
  test(name + ' is rejected without calling the getter, including on a repeat read', async (t) => {
    const errors = []
    t.mock.method(console, 'error', (msg) => errors.push(msg))
    let calls = 0
    const invalid = make({ get() { calls++; return 1 } })
    const shop = remoteChannel(cart())
    const selected = shop.controller.select((v) => v.revision === '31000' ? v.rows[0] : invalid)
    const seen = [], displayed = []
    const next = Promise.withResolvers()
    const off = selected.watch((v) => seen.push(v))
    const stop = selected.watchLatest(() => next.promise, (v) => displayed.push(v))
    const stream = selected.changes()
    const waiting = stream.next()
    shop.update(cart(56000))
    next.resolve('old')
    await turn()
    assert.equal(calls, 0)
    assert.equal(selected.getSnapshot(), undefined)
    assert.equal(selected.getSnapshot(), undefined)
    assert.deepEqual(await waiting, { done: false, value: undefined })
    assert.deepEqual(seen, [{ totalKrw: 31000 }, undefined])
    assert.deepEqual(displayed.filter(Boolean), [])
    assert.equal(shop.controller.select(() => invalid).getSnapshot(), undefined)
    assert.equal(calls, 0)
    assert.equal(errors.length, 2)
    assert.equal(shop.controller.getSnapshot().rows[0].totalKrw, 56000)
    stop()
    off()
    await stream.return()
    shop.end()
  })
}

test('checking observer return values cannot execute a then getter that reenters the owner', async (t) => {
  t.mock.method(console, 'error', () => {})
  let calls = 0
  const result = Object.defineProperty({}, 'then', {
    get() { calls++; shop.end('FORBIDDEN'); return null },
  })
  const shop = remoteChannel(cart(), undefined, () => result)
  const off = shop.controller.watch(() => result)
  await turn()
  assert.equal(calls, 0)
  assert.equal(shop.controller.getSnapshot().rows[0].totalKrw, 31000)
  off()
  shop.end()
})

test('a rejected native promise with a hidden then accessor is still handled safely', async (t) => {
  t.mock.method(console, 'error', () => {})
  let calls = 0
  const invalid = () => Object.defineProperty(Promise.reject(Error('private')), 'then', {
    get() { calls++; return 1 },
  })
  const shop = remoteChannel(cart())
  assert.equal(shop.controller.select(invalid).getSnapshot(), undefined)
  const off = shop.controller.watch(invalid)
  await turn()
  assert.equal(calls, 0)
  off()
  shop.end()
})

for (const create of [channel, remoteChannel]) {
  test(create.name + ' cannot read accessors while validating or copying a separate receipt', async () => {
    let calls = 0
    const shop = create(cart(), () => {
      shop.update(cart(56000))
      return { ...cart(56000), get busy() { calls++; return false } }
    })
    const c = shop.controller
    await assert.rejects(c.send(c.getSnapshot().actions[0]), { code: 'INVALID_RESPONSE' })
    assert.equal(calls, 0)
    assert.equal(c.getSnapshot().rows[0].totalKrw, 56000)
    assert.equal(c.getSnapshot().busy, false)
    shop.end()
  })
}

test('a busy display and a receipt cannot be republished as owner state after reset', async () => {
  const gate = Promise.withResolvers()
  const shop = remoteChannel(cart(), () => gate.promise)
  const c = shop.controller
  const call = c.send(c.getSnapshot().actions[0])
  const busy = c.getSnapshot()
  const done = cart(56000)
  Object.defineProperty(done.rows[0], extra, { value: { amount: 56000 } })
  shop.update(done)
  gate.resolve(done)
  const receipt = await call
  assert.equal(receipt.rows[0][extra].amount, 56000)
  assert.throws(() => { receipt.rows[0][extra].amount = 0 }, TypeError)
  shop.update(busy)
  shop.update(receipt)
  assert.equal(c.getSnapshot(), done)
  assert.equal(c.isCurrent(receipt), true)
  shop.reset()
  const blank = c.getSnapshot()
  for (const old of [busy, receipt, { ...cart(), actions: receipt.actions }]) {
    shop.update(old)
    assert.equal(c.getSnapshot(), blank)
    assert.equal(shop.latest(), blank)
    assert.deepEqual(c.getServerSnapshot().rows, [])
  }
  shop.update(cart())
  assert.equal(c.getSnapshot().rows[0].totalKrw, 31000)
  await assert.rejects(c.send(receipt.actions[0]), { code: 'STALE_VIEW' })
  shop.end()
})

for (const [method, reason] of [
  ['update', 'FORBIDDEN'], ['update', 'RECONNECTING'], ['commit', 'RECONNECTING'],
]) {
  test(reason + ' during an owner ' + method + ' cannot restore the old latest frame', () => {
    const shop = method === 'commit' ? channel(cart()) : remoteChannel(cart())
    let entered = false
    // Simulate synchronous owner reentry. The controller cannot prevent a
    // Proxy trap, but an interrupted publication must not survive its reset.
    const interrupted = new Proxy(cart(56000), {
      ownKeys(target) {
        if (!entered) {
          entered = true
          if (reason === 'FORBIDDEN') shop.end(reason)
          else shop.reset()
        }
        return Reflect.ownKeys(target)
      },
    })
    shop[method](interrupted)
    assert.ok(entered)
    shop.update(interrupted)
    shop.update({ ...interrupted })
    assert.equal(shop.latest().code, reason)
    assert.equal(shop.latest(), shop.controller.getSnapshot())
    assert.equal(shop.latest(), shop.controller.getServerSnapshot())
    assert.deepEqual(shop.latest().rows, [])
    assert.deepEqual(shop.latest().actions, [])
    shop.end()
  })
}

test('a local commit and a composed read check data before looking at revision or access', () => {
  let calls = 0, current = cart(), notify
  const bad = { ...cart(56000), get revision() { calls++; return '' } }
  const shop = channel(cart())
  assert.throws(() => shop.commit(bad))
  const external = {
    getSnapshot: () => current,
    subscribe(callback) { notify = callback; return () => {} },
  }
  const app = compose({ external }, undefined, assert.fail)
  current = bad
  assert.throws(notify)
  assert.throws(() => compose({ external }, undefined, assert.fail))
  assert.equal(calls, 0)
  assert.equal(app.controller.getSnapshot().external.rows[0].totalKrw, 31000)
  app.close()
  shop.end()
})

test('only an explicit local commit marks a completion, even when forwarding another owner', () => {
  const source = channel(cart()), sink = channel(cart())
  const seen = []
  const off = source.observe(sink.update)
  sink.observe((_, completed) => seen.push(completed))
  source.commit(cart(56000))
  const own = cart()
  sink.commit(own)
  assert.throws(() => sink.commit(own), { code: 'INVALID_RESPONSE' })
  assert.deepEqual(seen, [false, false, true])
  off()
  source.end()
  sink.end()
})

test('a composition closed during offer lookup cannot submit or endorse the old receipt', async () => {
  const frame = cart()
  let closeOnRead = false, sent = 0
  const external = {
    getSnapshot() {
      if (closeOnRead) app.close()
      return frame
    },
    subscribe: () => () => {},
    send() { sent++; return frame },
    isCurrent() { app.close(); return true },
  }
  let app = compose({ external })
  assert.equal(app.controller.isCurrent(frame), false)
  assert.deepEqual(app.controller.getSnapshot(), {})
  app = compose({ external })
  closeOnRead = true
  await assert.rejects(app.controller.send(frame.actions[0]), { code: 'CLOSED' })
  assert.equal(sent, 0)
  assert.deepEqual(app.controller.getSnapshot(), {})
})

for (const reconnecting of [false, true]) {
  test('closing during a composed ' + (reconnecting ? 'reset' : 'update') + ' keeps the app empty', async () => {
    const shop = remoteChannel(cart())
    let current = cart()
    const app = compose({
      shop: shop.controller,
      external: { getSnapshot: () => current, subscribe: () => () => {} },
    })
    const slow = app.controller.changes()
    const pending = slow.next()
    current = new Proxy(cart(56000), {
      ownKeys(target) {
        app.close()
        return Reflect.ownKeys(target)
      },
    })
    if (reconnecting) shop.reset()
    else shop.update(cart(56000))
    assert.equal(shop.observers(), 0)
    assert.deepEqual(app.controller.getSnapshot(), {})
    assert.deepEqual(app.controller.getServerSnapshot(), {})
    assert.deepEqual(await pending, { done: false, value: {} })
    assert.equal((await slow.next()).done, true)
    const late = app.controller.changes()
    assert.deepEqual(await late.next(), { done: false, value: {} })
    assert.equal((await late.next()).done, true)
    shop.end()
  })
}
