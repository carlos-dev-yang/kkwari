// A document owns all its kkwari tasks. Vary subscription and disposal order
// without changing authority, prices or the peer's responses. Counting a
// stream send proves a transport attempt, not a successful server write.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as turn } from 'node:timers/promises'
import { openApp } from '../../runtime/app.mjs'
import { compose, remoteChannel } from '../../runtime/controller.mjs'
import { openRealtime } from '../../adapters/realtime.mjs'
import { connectTab, openApp as openRoom } from '../../client/browser.mjs'
import { orderQueries, withQuery } from '../../client/query.mjs'
import { readers, taskReader } from '../../client/readers.mts'

const adjust = { sku: 'blue', direction: 'add' }
const frame = (revision, totalKrw = 52000) => ({
  protocol: 'relay.view/1', lang: 'ko', revision, busy: false, columns: [],
  rows: [{ totalKrw }], actions: [{ action: 'market.adjust', access: 'write' }],
})
const wire = (id, code) => JSON.stringify({
  protocol: 'relay.stream/2', id, ...(code
    ? { seq: 2, kind: 'end', code }
    : { seq: 1, kind: 'view', view: frame(id) }),
})
const result = (promise) => promise.then(() => 'accepted', (e) => e.code)
const own = (task) => () => ({ controller: task.controller, close: () => task.end() })
const order = (keys, open) => Object.fromEntries(keys.map((key) => [key, open(key)]))
const permutations = (keys) => keys.length
  ? keys.flatMap((key) => permutations(keys.filter((other) => other !== key)).map((p) => [key, ...p]))
  : [[]]
const reasons = ['FORBIDDEN', 'EXPIRED', 'CLOSED']

test('an immediate callback is not the end of an external subscription', async () => {
  for (const event of ['update', 'FORBIDDEN', 'EXPIRED']) {
    let current = frame('one', 31000), detached = 0
    const external = {
      getSnapshot: () => current,
      subscribe(notify) {
        notify()
        current = event === 'update' ? frame('two', 56000) : { revision: '', code: event, rows: [] }
        return () => { detached++ }
      },
      send: assert.fail,
    }
    const opening = openApp({ shop: () => ({ controller: external, close() {} }) })
    if (event === 'update') {
      const app = await opening
      assert.equal(app.controller.getSnapshot().shop.rows[0].totalKrw, 56000)
      assert.equal(app.controller.getServerSnapshot().shop.rows[0].totalKrw, 56000)
      await app.close()
    } else await assert.rejects(opening, { code: event })
    assert.equal(detached, 1)
  }
})

// An external subscription can publish into a different slot while the
// app is attaching. The first frame must include exactly that publication.
for (const event of [...reasons, 'update', 'reset']) {
  test('no registration gap when a sibling triggers ' + event, async () => {
    for (const keys of permutations(['shop', 'hook', 'feed'])) {
      const shop = remoteChannel(frame('before', 31000))
      const feed = remoteChannel(frame('feed'))
      const source = remoteChannel(frame('hook'))
      const changed = frame('after', 56000)
      const hook = {
        ...source.controller,
        getSnapshot: () => source.controller.getSnapshot(),
        subscribe(callback) {
          if (event === 'update') shop.update(changed)
          else if (event === 'reset') shop.reset()
          else feed.end(event)
          return source.controller.subscribe(callback)
        },
      }
      const openers = {
        hook: () => ({ controller: hook, close: () => source.end() }),
        shop: own(shop), feed: own(feed),
      }
      const opening = openApp(order(keys, (key) => openers[key]))
      if (reasons.includes(event)) {
        await assert.rejects(opening, { code: event }, keys.join(','))
      } else {
        const app = await opening
        const c = app.controller
        const view = readers(c).shop.view
        const first = event === 'reset' ? shop.latest() : changed
        assert.equal(c.getSnapshot().shop, first)
        assert.equal(c.getServerSnapshot().shop, first)
        assert.equal(view.getSnapshot().row?.totalKrw, event === 'reset' ? undefined : 56000)
        if (event === 'reset') {
          shop.update(changed)
          assert.equal(view.getSnapshot().row.totalKrw, 56000)
        }
        await app.close()
      }
      assert.equal(source.observers() + feed.observers() + shop.observers(), 0)
    }
  })
}

for (const [code, via] of [
  ['FORBIDDEN', 'end'], ['FORBIDDEN', 'disconnect'],
  ['EXPIRED', 'end'], ['EXPIRED', 'disconnect'], ['CLOSED', 'close'],
]) {
  test(via + ' ' + code + ' blocks every retained child before any stream or abort observer', async () => {
    for (const keys of permutations(['live', 'shop', 'feed'])) {
      const links = {}, tasks = {}, sent = [], attempts = [], reads = []
      let app, offer
      function inspect() {
        if (!offer) return
        const c = tasks.shop
        reads.push([Object.keys(app.controller.getSnapshot()).length,
          c.getSnapshot().rows.length, c.getServerSnapshot().rows.length, c.getSnapshot().actions.length])
        attempts.push(result(c.send(offer, adjust)))
      }
      app = await openApp(order(keys, (key) => async (signal) => {
        signal.addEventListener('abort', () => inspect(), { once: true })
        const owner = await openRealtime({
          signal, retries: 0,
          connect(link) {
            links[key] = link
            link.signal.addEventListener('abort', inspect, { once: true })
            link.packet(wire(key))
            return (raw) => sent.push(JSON.parse(raw).action)
          },
        })
        tasks[key] = owner.controller
        owner.controller.watch((v) => { if (!v.revision) inspect() })
        return owner
      }))
      const old = readers(app.controller).shop
      const run = old.view.getSnapshot().mutate.adjust
      offer = tasks.shop.getSnapshot().actions[0]
      assert.equal(old.totalKrw.getSnapshot(), 52000)
      assert.equal(tasks.shop.getSnapshot().rows[0].totalKrw, 52000)
      if (via === 'close') await app.close()
      else if (via === 'disconnect') links.feed.disconnect(code)
      else links.feed.packet(wire('feed', code))
      await app.close()
      assert.deepEqual(sent, [], keys.join(','))
      assert.equal(reads.length, 9)
      for (const read of reads) assert.deepEqual(read, [0, 0, 0, 0])
      for (const status of await Promise.all(attempts)) assert.equal(status, 'CLOSED')
      assert.equal(await result(run(adjust)), code)
      assert.equal(old.totalKrw.getSnapshot(), undefined)
    }
  })
}

test('a refusal before the first frame blocks already opened tasks before link cleanup', async () => {
  for (const code of ['FORBIDDEN', 'EXPIRED']) {
    const sent = []
    const shop = remoteChannel(frame('shop'), (msg) => sent.push(msg.action))
    const c = shop.controller, offer = c.getSnapshot().actions[0]
    let socket, atAbort, attempt
    const opening = openApp({
      shop: own(shop),
      feed: (signal) => openRealtime({
        signal,
        connect(link) {
          socket = link
          link.signal.addEventListener('abort', () => {
            atAbort = c.getSnapshot().rows
            attempt = result(c.send(offer, adjust))
          })
          return assert.fail
        },
      }),
    })
    await turn()
    socket.disconnect(code)
    await assert.rejects(opening, { code })
    assert.deepEqual(sent, [])
    assert.deepEqual(atAbort, [])
    assert.equal(await attempt, 'CLOSED')
  }
})

test('a reconnect clears its old link before abort, without ending other tasks', async () => {
  const peer = remoteChannel(frame('live', 31000))
  let app, socket, atAbort
  const shop = await openRealtime({
    connect(link) {
      socket = link
      link.signal.addEventListener('abort', () => {
        atAbort = [app.controller.getSnapshot().shop.rows, shop.controller.getServerSnapshot().actions]
      })
      link.packet(wire('shop'))
      return assert.fail
    },
  })
  app = await openApp({ live: own(peer), shop: () => shop })
  const old = shop.controller.getSnapshot().actions[0]
  socket.disconnect()
  try {
    assert.deepEqual(atAbort, [[], []])
    assert.equal(app.controller.getSnapshot().shop.code, 'RECONNECTING')
    assert.equal(app.controller.getSnapshot().live.rows[0].totalKrw, 31000)
    await assert.rejects(shop.controller.send(old, adjust), { code: 'STALE_VIEW' })
  } finally { await app.close() }
})

test('a reset is visible in all compositions before the first one notifies', () => {
  const shop = remoteChannel(frame('shop'))
  const first = compose({ shop: shop.controller }), second = compose({ shop: shop.controller })
  const prices = readers(second.controller).shop.totalKrw
  let during
  first.controller.watch((v) => {
    if (v.shop?.code === 'RECONNECTING') during = [prices.getSnapshot(), prices.getServerSnapshot()]
  })
  shop.reset()
  assert.deepEqual(during, [undefined, undefined])
  shop.update(frame('reconnected', 56000))
  assert.equal(prices.getSnapshot(), 56000)
  first.close()
  second.close()
  shop.end()
})

test('an explicit transport refusal retires the app for both thrown and rejected sends', async () => {
  for (const code of ['FORBIDDEN', 'EXPIRED']) for (const sync of [true, false]) {
    const peer = remoteChannel(frame('live'))
    const calls = []
    const shop = await openRealtime({
      retries: 0,
      connect(link) {
        link.packet(wire('shop'))
        return (raw) => {
          calls.push(JSON.parse(raw).action)
          if (sync) throw { code }
          return Promise.reject({ code })
        }
      },
    })
    const app = await openApp({ live: own(peer), shop: () => shop })
    const c = shop.controller
    await assert.rejects(c.send(c.getSnapshot().actions[0], adjust), { code })
    assert.deepEqual(calls, ['market.adjust'])
    assert.deepEqual(app.controller.getSnapshot(), {})
    assert.deepEqual(peer.latest().rows, [])
    await app.close()
  }
})

test('revocation inside a send diagnostic stops the transport even with asynchronous disposal', async () => {
  const sent = []
  const feed = remoteChannel(frame('feed'))
  const stream = await openRealtime({
    connect(link) {
      link.packet(wire('shop'))
      return (raw) => sent.push(JSON.parse(raw).action)
    },
    trace(event) {
      if (event.kind === 'send') feed.end('FORBIDDEN')
    },
  })
  const app = await openApp({
    feed: own(feed),
    shop: () => ({ ...stream, async close() { await turn(); stream.close() } }),
  })
  const c = stream.controller
  await assert.rejects(c.send(c.getSnapshot().actions[0], adjust), { code: 'CLOSED' })
  await app.close()
  assert.deepEqual(sent, [])
})

test('in-flight receipt, pending changes and delayed display cannot restore a retired child', async () => {
  const receipt = Promise.withResolvers(), render = Promise.withResolvers()
  const shown = [], sent = []
  const shop = remoteChannel(frame('one'), (msg) => { sent.push(msg.action); return receipt.promise })
  const feed = remoteChannel(frame('feed'))
  const app = await openApp({ feed: own(feed), shop: own(shop) })
  const c = shop.controller
  const amount = taskReader(c, 'shop').totalKrw
  const pending = c.send(c.getSnapshot().actions[0], adjust)
  const stream = amount.changes()
  const value = stream.next()
  amount.watchLatest(() => render.promise, (v) => shown.push(v))
  feed.end('EXPIRED')
  const late = frame('two', 56000)
  shop.update(late)
  receipt.resolve(late)
  render.resolve(52000)
  await assert.rejects(pending, { code: 'CLOSED' })
  await turn()
  assert.deepEqual(sent, ['market.adjust'])
  assert.deepEqual(await value, { done: false, value: undefined })
  assert.equal((await stream.next()).done, true)
  assert.equal(shown.some((v) => v !== undefined), false)
  assert.equal(amount.getSnapshot(), undefined)
  assert.equal(amount.getServerSnapshot(), undefined)
  assert.equal(c.isCurrent(late), false)
  await app.close()
})

test('new readers retain only the declared empty slots after closure or denial', async () => {
  for (const reason of reasons) {
    const shop = remoteChannel(frame('shop')), feed = remoteChannel(frame('feed'))
    const app = await openApp({ shop: own(shop), feed: own(feed) })
    if (reason === 'CLOSED') await app.close()
    else feed.end(reason)
    const late = readers(app.controller)
    assert.deepEqual(Object.keys(late).sort(), ['feed', 'shop', 'view'])
    assert.deepEqual(app.controller.getSnapshot(), {})
    assert.deepEqual(app.controller.getServerSnapshot(), {})
    assert.equal(late.shop.totalKrw.getSnapshot(), undefined)
    assert.equal(late.shop.view.getServerSnapshot(), undefined)
    assert.equal(late.feed.rows.getSnapshot(), undefined)
    const stream = late.shop.row.changes()
    assert.deepEqual(await stream.next(), { done: false, value: undefined })
    assert.equal((await stream.next()).done, true)
    assert.equal(shop.observers() + feed.observers(), 0)
    await app.close()
  }
})

test('a second owner cannot acquire or dispose of an already owned task', async () => {
  const shop = remoteChannel(frame('shop')), other = remoteChannel(frame('other'))
  const owner = own(shop)()
  const first = await openApp({ shop: () => owner })
  await assert.rejects(openApp({ other: own(other), shop: () => owner }), { code: 'DUPLICATE_OWNER' })
  assert.equal(other.latest().code, 'CLOSED')
  assert.equal(first.controller.getSnapshot().shop.rows[0].totalKrw, 52000)
  shop.update(frame('new', 56000))
  assert.equal(first.controller.getSnapshot().shop.rows[0].totalKrw, 56000)
  await first.close()
})

test('borrowers synchronously lose retired slots and keep independent tasks', async () => {
  for (const code of reasons) {
    const shop = remoteChannel(frame('shop')), feed = remoteChannel(frame('feed'))
    const other = remoteChannel(frame('other', 31000))
    let pulls = 0
    const borrowed = compose({
      shop: shop.controller, feed: feed.controller,
      live: { ...other.controller, getSnapshot() { pulls++; return other.latest() } },
    })
    const c = borrowed.controller
    const total = readers(c).shop.totalKrw
    const values = []
    total.watch((v) => values.push(v))
    let duringAbort
    const app = await openApp({
      shop(signal) {
        signal.addEventListener('abort', () => {
          duringAbort = [c.getSnapshot().shop.rows, c.getServerSnapshot().feed.rows,
            total.getSnapshot(), total.getServerSnapshot(), readers(c).shop.row.getSnapshot(),
            c.getSnapshot().live.rows[0].totalKrw, pulls]
        })
        return own(shop)()
      },
      feed: own(feed),
    })
    for (let i = 0; i < 100; i++) assert.equal(total.getSnapshot(), 52000)
    assert.equal(pulls, 1)
    if (code === 'CLOSED') await app.close()
    else feed.end(code)
    assert.deepEqual(duringAbort, [[], [], undefined, undefined, undefined, 31000, 1])
    assert.deepEqual(values, [52000, undefined])
    other.update(frame('fresh', 56000))
    assert.equal(c.getSnapshot().live.rows[0].totalKrw, 56000)
    borrowed.close()
    assert.equal(other.latest().revision, 'fresh')
    assert.equal(readers(c).shop.view.getSnapshot(), undefined)
    other.end()
    await app.close()
  }
})

test('retiring a borrowed task inside another read cannot reinsert a sampled row', async () => {
  const shop = remoteChannel(frame('shop')), feed = remoteChannel(frame('feed'))
  const live = remoteChannel(frame('live', 31000))
  let expire = false
  const external = {
    ...feed.controller,
    getSnapshot() {
      if (expire) {
        expire = false
        shop.end('EXPIRED')
      }
      return feed.latest()
    },
  }
  const borrowed = compose({ shop: shop.controller, live: live.controller, feed: external })
  const c = borrowed.controller
  const seen = []
  readers(c).shop.totalKrw.watch((value) => seen.push(value))
  expire = true
  live.update(frame('new', 56000))
  assert.deepEqual(seen, [52000, undefined])
  assert.deepEqual(c.getSnapshot().shop.rows, [])
  assert.deepEqual(c.getServerSnapshot().shop.actions, [])
  assert.equal(c.getSnapshot().live.rows[0].totalKrw, 56000)
  borrowed.close()
  feed.end()
  live.end()
})

test('a pre-bound query cannot open a port from an abort observer or during input validation', async () => {
  for (const duringInput of [false, true]) {
    const calls = [], life = new AbortController()
    const { orderHistory } = orderQueries({
      postMessage(packet, [port]) { calls.push(packet); port?.close() },
    }, life.signal)
    const shop = remoteChannel(frame('shop')), feed = remoteChannel(frame('feed'))
    const task = withQuery({ controller: shop.controller, close: () => life.abort() }, { orderHistory })
    let attempt
    const app = await openRoom({
      shop: () => task,
      feed(signal) {
        if (!duringInput) signal.addEventListener('abort', () => { attempt = result(orderHistory()) })
        return own(feed)()
      },
    })
    if (duringInput) {
      const input = new Proxy({ cursor: 'first' }, {
        ownKeys(target) { feed.end('EXPIRED'); return Reflect.ownKeys(target) },
      })
      attempt = result(orderHistory(input))
    } else feed.end('EXPIRED')
    await app.close()
    assert.deepEqual(calls, [])
    assert.equal(await attempt, 'EXPIRED')
  }
})

for (const code of reasons) {
  test(code + ' invalidates a retained query before a sibling can open another port', async (t) => {
    const links = {}, requests = [], aborts = [], attempts = []
    const worker = {
      postMessage(packet, [port]) {
        if (port) t.after(() => port.close())
        if (packet.cancel) return aborts.push(packet.cancel)
        if (packet.type) return requests.push({ call: packet.call, port })
        links[packet.key] = port
        port.postMessage(wire(packet.key))
      },
      terminate() {},
    }
    const tab = connectTab(worker)
    t.after(tab.close)
    worker.onmessage({ data: { type: 'ready', identity: {} } })
    const live = await tab.open({ base: '/live', transport: 'sse' })
    const shop = await tab.open({ base: '/shop', transport: 'ws' })
    const vote = await tab.open({ base: '/vote', transport: 'sse', selectable: true })
    const query = taskReader(shop.controller, 'shop').query
    let switchResult
    const app = await openRoom({
      live: () => live, shop: () => shop, vote: () => vote,
      feed(signal) {
        signal.addEventListener('abort', () => { switchResult = result(vote.switchTransport('ws')) })
        return tab.open({ base: '/feed', transport: 'ws', signal })
      },
    })
    const pending = result(query.orderHistory())
    const done = Promise.withResolvers()
    live.controller.watch((v) => {
      if (v.revision) return
      attempts.push(result(query.orderHistory()), result(app.controller.query.orderHistory()))
      done.resolve()
    })
    if (code === 'CLOSED') await app.close()
    else links.feed.postMessage(wire('feed', code))
    await done.promise
    requests[0].port.postMessage({ call: requests[0].call, value: { entries: [] } })
    await turn()
    assert.equal(requests.length, 1)
    assert.equal(await switchResult, 'CLOSED')
    assert.deepEqual(aborts, [requests[0].call])
    assert.equal(await pending, code)
    assert.deepEqual(await Promise.all(attempts), [code, code])
    const late = readers(app.controller).shop.query
    assert.equal(late, query)
    assert.equal(await result(late.orderHistory()), code)
    assert.equal(requests.length, 1)
    await app.close()
  })
}
