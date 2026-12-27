// Expectations come from market/{reject,free,order,offline,lost}, not generated declarations.
// Keep the real controller and its exact Offer and Receipt checks. Drive only its peer.
import assert from 'node:assert/strict'
import test from 'node:test'
import { compose, remoteChannel, viewProtocol } from '../../runtime/controller.mjs'
import { KkwariError } from '../../runtime/host.mjs'
import { confirmed, recoveryFor, trackReceipts } from '../../adapters/recovery.mjs'
import { connectTab } from '../../client/browser.mjs'
import { readers, taskReader } from '../../client/readers.mts'

const one = { sequence: 2, subtotalKrw: 28000, shippingKrw: 3000, totalKrw: 31000 }
const two = { sequence: 3, subtotalKrw: 56000, shippingKrw: 0, totalKrw: 56000 }
const action = (action, access = 'local') => ({ action, access, inputSchema: { required: [] } })
const frame = (revision, row, actions = [], code) => ({
  protocol: viewProtocol, lang: 'ko', revision, busy: false, columns: [],
  rows: row ? [row] : [], actions, code,
})
const ready = (n, row) => frame(n, row, [action('market.review'), action('market.adjust', 'write')])
const reviewing = (n, row) => frame(n, row, [action('market.back'), action('market.order', 'write')])
const amounts = ({ row, mutate }) => [
  row.subtotalKrw, row.shippingKrw, row.totalKrw, !!mutate.review, !!mutate.order,
]

test('one shop reader per displayed frame, no calls for reads, no extra commerce events for chart updates', async () => {
  const sent = []
  const shop = remoteChannel(frame('blank'), (command) => sent.push(command))
  const live = remoteChannel(frame('chart'), (command) => sent.push(command))
  const app = compose({ shop: shop.controller, live: live.controller })
  const views = readers(app.controller)
  const { view, row, totalKrw, shippingKrw } = views.shop
  assert.equal(row.getSnapshot(), undefined)
  assert.equal(totalKrw.getSnapshot(), undefined)
  shop.update(frame('zero', { totalKrw: 0, shippingKrw: 0 }))
  assert.equal(totalKrw.getSnapshot(), 0)
  const first = ready('before', one)
  shop.update(first)
  const frames = [], numbers = []
  const stop = view.watch((v) => frames.push(v))
  const off = totalKrw.watch((n) => numbers.push(n))
  for (let i = 0; i < 100; ++i) {
    live.update(frame('chart.' + i, { revenueKrw: i }))
    assert.equal(view.getSnapshot(), frames[0])
    assert.equal(views.view.getSnapshot().shop, frames[0])
    assert.equal(row.getSnapshot(), one)
    assert.equal(totalKrw.getSnapshot(), 31000)
    assert.equal(shippingKrw.getSnapshot(), 3000)
  }
  assert.equal(frames.length, 1)
  assert.equal(frames[0].actions[0], first.actions[0])
  assert.ok(Object.isFrozen(frames[0]) && Object.isFrozen(frames[0].mutate))
  shop.update(reviewing('review', one))
  shop.update(ready('back', one))
  shop.update(ready('free', two))
  assert.deepEqual(frames.map(amounts), [
    [28000, 3000, 31000, true, false],
    [28000, 3000, 31000, false, true],
    [28000, 3000, 31000, true, false],
    [56000, 0, 56000, true, false],
  ])
  assert.deepEqual(numbers, [31000, 56000])
  off()
  stop()
  shop.update(reviewing('detached', two))
  const after = []
  view.watch((v) => after.push(amounts(v)))()
  assert.deepEqual(after, [[56000, 0, 56000, false, true]])
  assert.deepEqual(sent, [])
  app.close()
  assert.equal(totalKrw.getSnapshot(), undefined)
  assert.equal(view.getSnapshot(), undefined)
  assert.equal(view.getServerSnapshot(), undefined)
  assert.equal(shop.observers() + live.observers(), 0)
})

test('submit the displayed Offer once, keep the old completion when the next frame arrives first', async () => {
  const calls = [], gate = Promise.withResolvers()
  const original = ready('1', one)
  const peer = remoteChannel(original, (command) => { calls.push(command); return gate.promise })
  const app = compose({ shop: peer.controller })
  const { view } = readers(app.controller).shop
  const adjust = view.getSnapshot().mutate.adjust
  const input = { sku: 'blue', direction: 'add' }
  const result = adjust(input)
  input.direction = 'less'
  assert.equal(view.getSnapshot().busy, true)
  assert.deepEqual(Object.keys(view.getSnapshot().mutate), [])
  await assert.rejects(adjust(input), { code: 'STALE_VIEW' })
  assert.deepEqual(calls, [{
    action: 'market.adjust', revision: '1', form: false,
    input: { sku: 'blue', direction: 'add' },
  }])
  const done = ready('2', two)
  peer.update(done)
  peer.update(ready('3', one))
  gate.resolve(done)
  const receipt = await result
  assert.equal(receipt.rows[0].totalKrw, 56000)
  assert.equal(view.getSnapshot().row.totalKrw, 31000)
  assert.equal(app.controller.isCurrent(receipt), false)
  assert.equal(view.getSnapshot().busy, false)
  assert.notEqual(view.getSnapshot().mutate.adjust, adjust)
  await assert.rejects(adjust(input), { code: 'STALE_VIEW' })
  assert.equal(calls.length, 1)
  app.close()
})

test('equal row and revision do not reauthorize an old review, an invalid input or a revoked slot', async () => {
  const sent = []
  const peer = remoteChannel(ready('unchanged', one), async (command) => {
    sent.push(command)
    throw new KkwariError('INVALID_INPUT')
  })
  const shop = taskReader(peer.controller, 'shop')
  const previous = shop.view.getSnapshot().mutate.review
  peer.update(ready('unchanged', one))
  await assert.rejects(previous(), { code: 'STALE_VIEW' })
  const { review, adjust } = shop.view.getSnapshot().mutate
  assert.equal(review.access, 'local')
  await assert.rejects(adjust({ sku: 'blue', direction: 1 }), { code: 'INVALID_INPUT' })
  assert.equal(sent[0].input.direction, 1)
  peer.end('FORBIDDEN')
  assert.equal(shop.view.getSnapshot().code, 'FORBIDDEN')
  assert.equal(shop.view.getSnapshot().mutate.review, undefined)
  assert.equal(shop.totalKrw.getSnapshot(), undefined)
  assert.equal(shop.totalKrw.getServerSnapshot(), undefined)
  await assert.rejects(review(), { code: 'FORBIDDEN' })
  assert.equal(sent.length, 1)
})

test('a failed receipt remains correlated with the explicit lookup, not a replay or a remount', async () => {
  const sent = []
  const peer = remoteChannel(reviewing('review', one), async ({ action: name }) => {
    sent.push(name)
    const done = name === 'market.order'
      ? frame('uncertain', one, [action('market.status', 'read')], 'TRANSPORT')
      : frame('confirmed', { totalKrw: 0 }, [action('market.read', 'read')])
    peer.update(done)
    return done
  })
  const owner = trackReceipts({ controller: peer.controller }, recoveryFor(['market.status']))
  const app = compose({ shop: owner.controller })
  const { view } = readers(app.controller).shop
  const order = view.getSnapshot().mutate.order
  const receipt = await order()
  assert.equal(receipt.code, 'TRANSPORT')
  assert.equal(app.controller.isCurrent(receipt), true)
  const waiting = confirmed(receipt)
  const { mutate } = readers(app.controller).shop.view.getSnapshot()
  assert.deepEqual(Object.keys(mutate), ['status'])
  assert.equal(mutate.status.access, 'read')
  await assert.rejects(order(), { code: 'STALE_VIEW' })
  assert.deepEqual(sent, ['market.order'])
  await mutate.status()
  assert.equal(await waiting, true)
  assert.deepEqual(sent, ['market.order', 'market.status'])
  app.close()
})

test('the browser port stays silent for 100 field reads and loses a write without replay', async (t) => {
  const messages = [], events = []
  // Use connectTab's real MessageChannel and stream decoder. Only the peer
  // is scripted. Closing the link after one write must reject that Promise.
  const worker = {
    postMessage({ key }, [port]) {
      assert.equal(key, 'shop')
      t.after(() => port.close())
      port.onmessage = ({ data }) => {
        if (!data) return
        messages.push(JSON.parse(data))
        port.postMessage({ failure: 'DISCONNECTED' })
      }
      port.postMessage(JSON.stringify({
        protocol: 'relay.stream/2', id: 'shop', seq: 1, kind: 'view',
        view: reviewing('shown', one),
      }))
    },
    terminate() {},
  }
  const tab = connectTab(worker, (event) => events.push(event))
  t.after(tab.close)
  worker.onmessage({ data: { type: 'ready', identity: {} } })
  const owner = await tab.open({ base: '/shop', transport: 'ws' })
  const shop = taskReader(owner.controller, 'shop')
  const stop = shop.totalKrw.watch(() => {})
  for (let n = 0; n < 100; n++) assert.equal(shop.totalKrw.getSnapshot(), 31000)
  stop()
  assert.equal(events.filter((e) => e.type === 'command').length, 0)
  assert.deepEqual(messages, [])
  const order = shop.view.getSnapshot().mutate.order
  const result = order()
  await assert.rejects(order(), { code: 'BUSY' })
  await assert.rejects(result, { code: 'RESULT_UNKNOWN' })
  assert.equal(shop.totalKrw.getSnapshot(), undefined)
  assert.equal(shop.view.getSnapshot().mutate.order, undefined)
  assert.deepEqual(messages.map((m) => m.action), ['market.order'])
  assert.equal(events.filter((e) => e.type === 'command').length, 1)
})

test('no button can be fabricated by a name, a different module, a different access or a missing grant', () => {
  const channel = remoteChannel(frame('1', { total: 0 }, [action('gallery.read', 'read')]), assert.fail)
  const voter = taskReader(channel.controller, 'vote')
  assert.equal(voter.choice.getSnapshot(), undefined)
  assert.equal(voter.view.getSnapshot().mutate.cast, undefined)
  channel.update(frame('2', { total: 1, choice: 'blue' }, [
    action('gallery.cast', 'write'), action('market.order', 'write'), action('gallery.read', 'write'),
  ]))
  assert.equal(voter.choice.getSnapshot(), 'blue')
  assert.deepEqual(Object.keys(voter.view.getSnapshot().mutate), ['cast'])
  channel.end()
})
