import test from 'node:test'
import assert from 'node:assert/strict'
import { channel, compose, remoteChannel } from '../../runtime/controller.mjs'

// A frozen wrapper can come from a publisher, a selector or a receipt.
// Deliberately leave different layers mutable at the point of hand-off.
function cart(totalKrw = 31000) {
  const product = Object.assign(Object.create(null), { sku: 'blue' })
  return Object.freeze({
    protocol: 'relay.view/1',
    lang: 'ko',
    revision: String(totalKrw),
    rows: [{ totalKrw, products: Object.freeze([product]) }],
    columns: [Object.freeze({ name: 'products', columns: [{ name: 'sku' }] })],
    actions: [Object.freeze({
      action: 'market.adjust', access: 'write', inputSchema: { required: ['sku', 'direction'] },
    })],
    busy: false,
  })
}

function protectedFields(frame, expected) {
  assert.throws(() => { frame.rows[0].totalKrw = 100 }, TypeError)
  assert.throws(() => { frame.rows[0].products[0].sku = 'other' }, TypeError)
  assert.throws(() => { frame.columns[0].columns[0].name = 'wrong' }, TypeError)
  assert.throws(() => frame.actions[0].inputSchema.required.pop(), TypeError)
  assert.throws(() => frame.actions.splice(0, 1), TypeError)
  assert.equal(frame.rows[0].totalKrw, expected)
  assert.equal(frame.rows[0].products[0].sku, 'blue')
  assert.equal(frame.columns[0].columns[0].name, 'sku')
  assert.deepEqual(frame.actions[0].inputSchema.required, ['sku', 'direction'])
}

for (const create of [channel, remoteChannel]) {
  test(create.name + ' protects every layer of the initial view, update and app selection', async () => {
    const shop = create(cart())
    const app = compose({ shop: shop.controller })
    const first = shop.controller.getSnapshot()
    const selected = app.controller.select((v) => v.shop)
    const other = selected.changes()
    assert.equal(selected.getServerSnapshot(), first)
    assert.equal((await other.next()).value, first)
    protectedFields(first, 31000)
    shop.update(cart(56000))
    const next = selected.getSnapshot()
    assert.equal(next, shop.controller.getSnapshot())
    assert.equal((await other.next()).value, next)
    protectedFields(next, 56000)
    assert.equal(selected.getServerSnapshot().rows[0].totalKrw, 31000)
    await other.return()
    app.close()
    shop.end()
  })

  test(create.name + ' protects a historical receipt even if a later frame already won', async () => {
    const shop = create(cart(0), () => {
      const original = cart()
      shop.update(original)
      shop.update(cart(56000))
      return original
    })
    const c = shop.controller
    const receipt = await c.send(c.getSnapshot().actions[0])
    protectedFields(receipt, 31000)
    protectedFields(c.getSnapshot(), 56000)
    assert.equal(c.isCurrent(receipt), false)
    await assert.rejects(c.send(receipt.actions[0]), { code: 'STALE_VIEW' })
    shop.end()
  })
}

test('a shallow-frozen selection protects nested arrays, repeated references and plain cycles', () => {
  const shop = remoteChannel(cart())
  const selected = shop.controller.select((view) => {
    const info = { amount: view.rows[0].totalKrw, offer: view.actions[0] }
    info.self = info
    return Object.freeze({ lines: [info, info] })
  })
  const result = selected.getSnapshot()
  assert.equal(result, selected.getServerSnapshot())
  assert.equal(result.lines[0].offer, shop.controller.getSnapshot().actions[0])
  assert.equal(result.lines[0], result.lines[1].self)
  assert.throws(() => { result.lines[0].amount = 100 }, TypeError)
  assert.throws(() => result.lines.push({}), TypeError)
  assert.equal(selected.getSnapshot().lines[1].amount, 31000)
  const cycle = shop.controller.select(() => {
    const entries = []
    entries.push(entries)
    return entries
  }).getSnapshot()
  assert.equal(cycle[0], cycle)
  assert.ok(Object.isFrozen(cycle))
  shop.end()
})

test('a selection treats functions and non-record objects as opaque values', () => {
  class Draft { fields = { note: 'mine' } }
  const draft = new Draft()
  const form = new FormData()
  const bytes = new Uint8Array([1])
  const run = () => {}
  const stop = new AbortController()
  const shop = remoteChannel(cart())
  const picked = shop.controller.select(() => ({ draft, form, bytes, run, signal: stop.signal })).getSnapshot()
  assert.ok(Object.isFrozen(picked))
  for (const value of [draft, draft.fields, form, bytes, run, stop.signal]) assert.ok(!Object.isFrozen(value))
  assert.equal(picked.run, run)
  assert.equal(picked.form, form)
  form.set('field', 'typed')
  draft.fields.note = 'updated'
  stop.abort()
  assert.equal(stop.signal.aborted, true)
  shop.end()
})

test('a nested accessor cannot run code while protecting a selection or leak its old row', (t) => {
  const shop = remoteChannel(cart())
  const messages = []
  t.mock.method(console, 'error', (msg) => messages.push(msg))
  let reads = 0
  const picked = shop.controller.select((v) => v.revision === '31000'
    ? v.rows[0]
    : { nested: { get amount() { reads++; return 100 } } })
  assert.equal(picked.getSnapshot().totalKrw, 31000)
  shop.update(cart(56000))
  assert.equal(picked.getSnapshot(), undefined)
  assert.equal(reads, 0)
  assert.deepEqual(messages, ['kkwari selector failed'])
  shop.end()
})

test('a rejected getter cannot poison the checked-object cache or execute on an update', (t) => {
  const shop = remoteChannel(cart())
  const messages = []
  t.mock.method(console, 'error', (msg) => messages.push(msg))
  let reads = 0
  const invalid = { get then() { reads++; return 'not a function' } }
  const bad = { ...cart(), get actions() { reads++; return [] } }
  for (let i = 0; i < 2; ++i) {
    assert.equal(shop.controller.select(() => invalid).getSnapshot(), undefined)
    assert.throws(() => shop.update(bad), TypeError)
  }
  assert.equal(reads, 0)
  assert.deepEqual(messages, ['kkwari selector failed', 'kkwari selector failed'])
  assert.equal(shop.controller.getSnapshot().rows[0].totalKrw, 31000)
  shop.end()
})

test('reusing a checked row array skips every subsequent walk, including through a selection', () => {
  let visits = 0
  const rows = new Proxy(Array.from({ length: 1000 }, (_, id) => ({ id })), {
    ownKeys(target) { visits++; return Reflect.ownKeys(target) },
  })
  const frame = Object.freeze({ ...cart(), rows })
  const shop = remoteChannel(frame)
  const first = visits
  assert.ok(first > 0)
  assert.ok(Object.isFrozen(rows[999]))
  const off = shop.controller.select((v) => ({ items: v.rows })).watch(() => {})
  for (let i = 0; i < 300; i++) shop.update({ ...frame })
  assert.equal(visits, first)
  off()
  shop.end()
})

test('copy valid array and repeated form input once, reject cycles, leave all drafts writable', async () => {
  const sent = []
  const shop = remoteChannel(cart(), ({ input }) => {
    sent.push(input)
    const next = cart(56000)
    shop.update(next)
    return next
  })
  const submit = (input) => shop.controller.send(shop.controller.getSnapshot().actions[0], input)
  const draft = { items: [{ sku: 'blue' }] }
  const first = submit(draft)
  draft.items[0].sku = 'other'
  draft.items.push({})
  await first
  const form = new FormData()
  form.append('sku', 'blue')
  form.append('sku', 'coast')
  const second = submit(form)
  form.set('sku', 'other')
  await second
  const cyclic = { items: [] }
  cyclic.items.push(cyclic)
  await assert.rejects(submit(cyclic), { code: 'INVALID_INPUT' })
  cyclic.items.pop()
  assert.deepEqual(sent, [{ items: [{ sku: 'blue' }] }, [['sku', 'blue'], ['sku', 'coast']]])
  shop.end()
})
