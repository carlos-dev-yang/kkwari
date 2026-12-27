// Independent presentation checks. No timers, Worker, network or renderer.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as turn } from 'node:timers/promises'
import { remoteChannel, compose } from '../../runtime/controller.mjs'
import { openApp } from '../../runtime/app.mjs'

const cart = (totalKrw, revision = String(totalKrw)) => ({
  protocol: 'relay.view/1',
  lang: 'ko',
  revision,
  rows: [{ totalKrw }],
  columns: [],
  busy: false,
  actions: [{ action: 'market.review', access: 'local' }],
})
const amount = (v) => v.rows[0]?.totalKrw

// Keep even the aborted promises pending until the test explicitly resolves
// them. The preparation deliberately does not cooperate with cancellation.
function delayed(reader, options) {
  const work = [], shown = []
  const stop = reader.watchLatest(
    (value, signal) => {
      const job = Promise.withResolvers()
      work.push({ ...job, value, signal })
      return job.promise
    },
    (result) => shown.push(result),
    options,
  )
  return { stop, work, shown }
}

test('thenables and faulty selectors clear every read path without logging the value', async (t) => {
  const { controller: c, update, reset, end } = remoteChannel(cart(0))
  const messages = []
  t.mock.method(console, 'error', (...args) => messages.push(String(args)))
  const values = [], other = []
  let thenCalls = 0
  c.watch((v) => other.push(amount(v)))
  const total = c.select((v) => {
    switch (v.revision) {
      case 'promise': return Promise.reject(Error('customer'))
      case 'thenable': return { then() { thenCalls++ } }
      case 'getter': return { get then() { throw Error('customer') } }
      case 'throw': throw Error('customer')
      default: return amount(v)
    }
  })
  const changes = total.changes()
  total.watch((v) => values.push(v))
  assert.equal(total.getSnapshot(), 0)
  for (const revision of ['promise', 'thenable', 'getter', 'throw']) {
    update(cart(31000))
    update(cart(56000, revision))
    assert.equal(total.getSnapshot(), undefined, revision)
    assert.equal(values.at(-1), undefined, revision)
    assert.deepEqual(await changes.next(), { done: false, value: undefined })
    assert.equal(other.at(-1), 56000)
  }
  reset()
  assert.equal(total.getServerSnapshot(), undefined)
  update(cart(56000))
  assert.equal(total.getSnapshot(), 56000)
  end('FORBIDDEN')
  assert.equal((await changes.next()).value, undefined)
  assert.equal((await changes.next()).done, true)
  await turn()
  assert.equal(messages.length, 4)
  assert.equal(thenCalls, 0)
  assert.match(messages[0], /synchronous.*watchLatest/)
  assert.match(messages[1], /synchronous.*watchLatest/)
  assert.doesNotMatch(String(messages), /customer|31000|56000/)
})

test('overlapping displays are independent, skip unchanged values and only commit the latest work', async () => {
  const shop = remoteChannel(cart(31000))
  const live = remoteChannel(cart(0))
  const app = compose({ shop: shop.controller, live: live.controller })
  const total = app.controller.select((v) => v.shop?.rows[0]?.totalKrw)
  const observed = []
  const off = total.watch((n) => observed.push(n))
  const slow = total.changes()
  const a = delayed(total)
  const b = delayed(total)
  live.update(cart(1))
  assert.equal(a.work.length, 1)
  a.stop()
  a.stop()
  assert.equal(a.work[0].signal.aborted, true)
  assert.equal(b.work[0].signal.aborted, false)
  shop.update(cart(56000))
  assert.equal(b.work[0].signal.aborted, true)
  b.work[1].resolve('56,000')
  await turn()
  a.work[0].resolve('31,000')
  b.work[0].resolve('31,000')
  await turn()
  assert.deepEqual(observed, [31000, 56000])
  assert.deepEqual(await slow.next(), { done: false, value: 56000 })
  assert.deepEqual(a.shown.filter(Boolean), [])
  assert.deepEqual(b.shown.filter(Boolean), ['56,000'])
  assert.equal(b.shown.at(-1), '56,000')
  off()
  await slow.return()
  b.stop()
  assert.equal(b.shown.at(-1), undefined)
  assert.ok(b.work[1].signal.aborted)
  shop.update(cart(0))
  const first = delayed(total)
  assert.equal(first.work[0].value, 0)
  assert.equal(app.controller.getSnapshot().shop.actions[0], shop.controller.getSnapshot().actions[0])
  app.close()
  assert.ok(first.work[0].signal.aborted)
  first.work[0].resolve('0')
  await turn()
  assert.deepEqual(first.shown.filter(Boolean), [])
  assert.equal(shop.observers() + live.observers(), 0)
})

test('reset, ABA, subscriber abort, failed work and revocation never restore stale results', async (t) => {
  const { controller: c, update, reset, end, observers } = remoteChannel(cart(31000))
  const total = c.select(amount)
  const life = new AbortController()
  const a = delayed(total, { signal: life.signal })
  const messages = []
  t.mock.method(console, 'error', (...args) => messages.push(String(args)))
  reset()
  assert.ok(a.work[0].signal.aborted)
  assert.equal(a.shown.at(-1), undefined)
  update(cart(31000))
  assert.equal(a.work.length, 2)
  a.work[1].resolve('new')
  await turn()
  a.work[0].resolve('old')
  await turn()
  assert.equal(a.shown.at(-1), 'new')
  update(cart(56000))
  a.work[2].reject(Error('private rendering failure'))
  await turn()
  assert.equal(a.shown.at(-1), undefined)
  assert.equal(messages.length, 1)
  assert.doesNotMatch(String(messages), /private/)
  update(cart(0))
  life.abort()
  assert.ok(a.work[3].signal.aborted)
  assert.equal(observers(), 0)
  assert.equal(delayed(total, { signal: life.signal }).work.length, 0)
  update(cart(56000))
  const b = delayed(total)
  const root = delayed(c)
  b.work[0].resolve('current')
  await turn()
  assert.equal(b.shown.at(-1), 'current')
  end('FORBIDDEN')
  assert.equal(b.shown.at(-1), undefined)
  assert.ok(root.work[0].signal.aborted)
  assert.equal(root.work.length, 1)
  assert.equal(delayed(c).work.length, 0)
  assert.equal(observers(), 0)
  root.work[0].resolve('sensitive')
  a.work[3].resolve('revoked')
  await turn()
  assert.deepEqual(a.shown.filter(Boolean), ['new'])
  assert.deepEqual(root.shown.filter(Boolean), [])
})

test('cancellation and revocation purge even a requested but not yet delivered iterator value', async () => {
  const { controller: c, update, end, observers } = remoteChannel(cart(31000))
  const life = new AbortController()
  const a = c.select(amount).changes({ signal: life.signal })
  const b = c.changes()
  const buffered = a.next()
  life.abort()
  assert.deepEqual(await buffered, { done: true, value: undefined })
  await b.next()
  const waiting = b.next()
  update(cart(56000))
  end('FORBIDDEN')
  assert.equal((await waiting).value.code, 'FORBIDDEN')
  assert.equal((await b.next()).done, true)
  assert.equal(observers(), 0)
})

test('an abort in the first projection cannot leave an iterator attached or filled', async () => {
  const shop = remoteChannel(cart(31000))
  const life = new AbortController()
  const rows = shop.controller.select((v) => {
    life.abort()
    return amount(v)
  }).changes({ signal: life.signal })
  assert.equal(shop.observers(), 0)
  assert.deepEqual(await rows.next(), { done: true, value: undefined })
  shop.end()
})

for (const read of ['getSnapshot', 'getServerSnapshot']) {
  test('a nested revocation purges the synchronous ' + read + ' already in progress', () => {
    const shop = remoteChannel(cart(31000))
    const total = shop.controller.select((v) => {
      if (v.revision) shop.end('FORBIDDEN')
      return amount(v)
    })
    assert.equal(total[read](), undefined)
    assert.equal(total[read](), undefined)
  })
}

test('reentrant abort during attachment and a nested revocation cannot restart an obsolete job', async () => {
  const shop = remoteChannel(cart(31000))
  const total = shop.controller.select(amount)
  const life = new AbortController()
  const shown = []
  total.watchLatest(
    () => {
      life.abort()
      return 'late'
    },
    (v) => shown.push(v),
    { signal: life.signal },
  )
  assert.equal(shop.observers(), 0)
  const display = delayed(total)
  display.work[0].signal.addEventListener('abort', () => shop.end('EXPIRED'))
  shop.update(cart(56000))
  display.work[0].resolve('private')
  await turn()
  assert.equal(display.work.length, 1)
  assert.deepEqual(display.shown.filter(Boolean), [])
  assert.deepEqual(shown.filter(Boolean), [])
  assert.equal(shop.observers(), 0)
})

test('an owning app revokes all readers and actions together when one grant is lost', async () => {
  const shop = remoteChannel(cart(31000))
  const feed = remoteChannel(cart(1))
  const own = (task) => () => ({ controller: task.controller, close: () => task.end() })
  const app = await openApp({ shop: own(shop), feed: own(feed) })
  const c = app.controller
  const before = c.getSnapshot().shop.actions[0]
  const total = c.select((v) => v.shop?.rows[0]?.totalKrw)
  const display = delayed(total)
  const rows = c.changes()
  feed.end('FORBIDDEN')
  assert.ok(display.work[0].signal.aborted)
  assert.deepEqual(c.getSnapshot(), {})
  assert.deepEqual(c.getServerSnapshot(), {})
  assert.deepEqual(await rows.next(), { done: false, value: {} })
  assert.equal((await rows.next()).done, true)
  await assert.rejects(c.send(before), { code: 'FORBIDDEN' })
  shop.update(cart(56000))
  display.work[0].resolve('private')
  await app.close()
  assert.deepEqual(display.shown.filter(Boolean), [])
  assert.equal(total.getSnapshot(), undefined)
  assert.equal(shop.observers() + feed.observers(), 0)
})

test('a grant lost before the last opener resolves cannot expose an initial app view', async () => {
  const shop = remoteChannel(cart(31000))
  const feed = remoteChannel(cart(1))
  const late = Promise.withResolvers()
  const open = openApp({
    shop: () => ({ controller: shop.controller, close: () => shop.end() }),
    feed: () => late.promise,
  })
  shop.end('EXPIRED')
  late.resolve({ controller: feed.controller, close: () => feed.end() })
  await assert.rejects(open, { code: 'EXPIRED' })
  assert.deepEqual(feed.controller.getSnapshot().rows, [])
  assert.equal(shop.observers() + feed.observers(), 0)
})
