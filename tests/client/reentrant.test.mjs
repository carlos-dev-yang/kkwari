// Deliberately reenter the owner before another observer runs. A promise
// that ignores its signal must never commit an earlier person's display.
import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as turn } from 'node:timers/promises'
import { channel, compose, remoteChannel } from '../../runtime/controller.mjs'
import { openApp } from '../../runtime/app.mjs'
import { confirmed, recoveryFor, trackReceipts } from '../../adapters/recovery.mjs'

const cart = (totalKrw = 31000, revision = 'one') => ({
  protocol: 'relay.view/1', lang: 'ko', revision,
  rows: [{ totalKrw }], columns: [], busy: false,
  actions: [{ action: 'market.adjust', access: 'write' }],
})
const amount = (v) => v?.rows[0]?.totalKrw
function screen(reader) {
  const jobs = [], shown = []
  const stop = reader.watchLatest(
    (value, signal) => {
      const task = Promise.withResolvers()
      jobs.push({ value, signal, ...task })
      return task.promise
    },
    (output) => shown.push(output),
  )
  return { jobs, shown, stop }
}

for (const grouped of [false, true]) {
  test((grouped ? 'composed' : 'single') + ' reattachment during reset cannot hide the reset', async () => {
    const shop = remoteChannel(cart())
    const first = shop.controller.getSnapshot()
    // An earlier observer supplies the reconnect frame before later ones
    // would have had a chance to see the empty view.
    shop.controller.watch((view) => {
      if (view.code === 'RECONNECTING') shop.update(cart(31000, 'new'))
    })
    const app = grouped ? compose({ shop: shop.controller }) : undefined
    const c = app?.controller ?? shop.controller
    const focus = (view) => grouped ? view.shop : view
    const price = c.select((v) => amount(focus(v)))
    const view = c.select(focus)
    const seen = []
    view.watch((v) => seen.push(v?.revision))
    const slow = view.changes()
    const pending = slow.next()
    const display = screen(price)
    shop.reset()
    assert.deepEqual(seen, ['one', '', 'new'])
    assert.deepEqual(view.getServerSnapshot().rows, [])
    assert.deepEqual(view.getServerSnapshot().actions, [])
    assert.equal(price.getServerSnapshot(), undefined)
    assert.equal((await pending).value, view.getSnapshot())
    assert.equal(view.getSnapshot().revision, 'new')
    assert.notEqual(first.actions[0], view.getSnapshot().actions[0])
    await assert.rejects(c.send(first.actions[0]), { code: 'STALE_VIEW' })
    assert.equal(display.jobs.length, 2)
    assert.ok(display.jobs[0].signal.aborted)
    display.jobs[1].resolve('new')
    display.jobs[0].resolve('old')
    await turn()
    assert.deepEqual(display.shown.filter(Boolean), ['new'])
    app?.close()
    shop.end()
    assert.equal(display.shown.at(-1), undefined)
    assert.equal(shop.observers(), 0)
    assert.equal((await slow.next()).value?.rows.length ?? 0, 0)
    assert.equal((await slow.next()).done, true)
  })
}

test('a composed reset invalidates a prior job even when the selected fallback is equal', async () => {
  const shop = remoteChannel(cart(0))
  const other = remoteChannel(cart(56000))
  const app = compose({ shop: shop.controller, other: other.controller })
  const display = screen(app.controller.select((v) => amount(v.shop) ?? 0))
  shop.reset()
  assert.ok(display.jobs[0].signal.aborted)
  assert.equal(amount(app.controller.getSnapshot().other), 56000)
  display.jobs[0].resolve('old')
  await turn()
  assert.ok(!display.shown.includes('old'))
  app.close()
  shop.end()
  other.end()
})

for (const create of [channel, remoteChannel]) {
  test(create.name + ' rechecks the offer after copying a form that changes the current view', async () => {
    const sent = []
    const shop = create(cart(), (msg) => sent.push(msg))
    const c = shop.controller
    class Form extends FormData {
      entries() {
        shop.update(cart(56000, 'two'))
        return super.entries()
      }
    }
    const app = compose({ shop: c })
    for (const target of [c, app.controller])
      await assert.rejects(target.send(c.getSnapshot().actions[0], new Form()), { code: 'STALE_VIEW' })
    assert.deepEqual(sent, [])
    assert.equal(amount(c.getSnapshot()), 56000)
    app.close()
    shop.end()
  })

  test(create.name + ' keeps the final A when reentrant delivery queues A, B, then the same A', async () => {
    const first = cart()
    const shop = create(cart(0, 'zero'))
    const c = shop.controller
    let nested = false
    c.watch((v) => {
      if (v === first && !nested) {
        nested = true
        shop.update(cart(56000, 'two'))
        shop.update(first)
      }
    })
    const seen = []
    c.watch((v) => seen.push(v.revision))
    const display = screen(c.select(amount))
    const slow = c.changes()
    shop.update(first)
    assert.deepEqual(seen, ['zero', 'one', 'two', 'one'])
    assert.equal(c.getSnapshot(), shop.latest())
    assert.equal((await slow.next()).value.actions[0], first.actions[0])
    for (const job of display.jobs.toReversed()) job.resolve(job.value)
    await turn()
    assert.deepEqual(display.shown.filter((n) => n !== undefined), [31000])
    shop.end()
    assert.equal(shop.observers(), 0)
  })
}

test('unsubscribing inside selection prevents even the callback that triggered it', () => {
  const shop = remoteChannel(cart())
  const seen = []
  const selection = shop.controller.select((v) => {
    if (v.revision === 'two') detach()
    return amount(v)
  })
  const detach = selection.watch((n) => seen.push(n))
  shop.update(cart(56000, 'two'))
  assert.deepEqual(seen, [31000])
  assert.equal(shop.observers(), 0)
  shop.end()
})

for (const code of ['FORBIDDEN', 'EXPIRED']) {
  test(code + ' bars sibling reads and submissions even inside a previously attached observer', async () => {
    const calls = []
    const shop = remoteChannel(cart(), (msg) => {
      calls.push(msg)
      throw Error('unexpected request')
    })
    const feed = remoteChannel(cart(0))
    let c, atLoss, attempted, duringComposition
    const earlier = compose({ feed: feed.controller })
    earlier.controller.watch((v) => {
      if (v.feed?.code === code) duringComposition = c.getSnapshot()
    })
    feed.controller.watch((v) => {
      if (v.code !== code) return
      atLoss = [c.getSnapshot(), c.getServerSnapshot()]
      shop.update(cart(56000, 'two'))
      attempted = c.send(shop.controller.getSnapshot().actions[0]).catch((e) => e.code)
    })
    const open = (task) => () => ({ controller: task.controller, close: () => task.end() })
    const app = await openApp({ shop: open(shop), feed: open(feed) })
    c = app.controller
    const seen = [], display = screen(c.select((v) => amount(v.shop)))
    c.watch((v) => seen.push(amount(v.shop)))
    const slow = c.changes()
    const pending = slow.next()
    feed.end(code)
    assert.deepEqual(atLoss, [{}, {}])
    assert.deepEqual(duringComposition, {})
    assert.deepEqual(c.getSnapshot(), {})
    assert.deepEqual(c.getServerSnapshot(), {})
    assert.deepEqual(seen, [31000, undefined])
    assert.deepEqual(await pending, { done: false, value: {} })
    assert.equal((await slow.next()).done, true)
    assert.equal(await attempted, code)
    assert.deepEqual(calls, [])
    assert.ok(display.jobs[0].signal.aborted)
    display.jobs[0].resolve('old')
    const late = screen(c)
    const lateRows = c.changes()
    assert.deepEqual(await lateRows.next(), { done: false, value: {} })
    assert.equal((await lateRows.next()).done, true)
    await app.close()
    assert.deepEqual(display.shown.filter(Boolean), [])
    assert.deepEqual(late.jobs, [])
    earlier.close()
    assert.equal(shop.observers() + feed.observers(), 0)
  })
}

test('final app notification cannot dispatch through a retained child capability', async () => {
  const calls = []
  const shop = remoteChannel(cart(), (msg) => calls.push(msg))
  const feed = remoteChannel(cart(0))
  const before = shop.controller.getSnapshot().actions[0]
  let life, atAbort, atNotice, submit
  const app = await openApp({
    shop(signal) {
      life = signal
      signal.addEventListener('abort', () => { atAbort = app.controller.getSnapshot() })
      return { controller: shop.controller, close: () => shop.end() }
    },
    feed: () => ({ controller: feed.controller, close: () => feed.end() }),
  })
  app.controller.watch((v) => {
    if (v.shop) return
    atNotice = life.aborted
    submit = shop.controller.send(before).catch((e) => e.code)
  })
  feed.end('FORBIDDEN')
  await app.close()
  assert.deepEqual(atAbort, {})
  assert.equal(atNotice, true)
  assert.equal(life.reason, 'FORBIDDEN')
  assert.equal(await submit, 'CLOSED')
  assert.deepEqual(calls, [])
  assert.equal(shop.observers() + feed.observers(), 0)
})

test('an observer revoking the unlocked frame cannot leak that frame as a late receipt', async () => {
  const shop = remoteChannel(cart(), () => {
    const done = cart(56000, 'two')
    shop.update(done)
    return done
  })
  const c = shop.controller
  c.watch((v) => {
    if (v.revision === 'two' && !v.busy) shop.end('FORBIDDEN')
  })
  await assert.rejects(c.send(c.getSnapshot().actions[0]), { code: 'FORBIDDEN' })
  assert.deepEqual(c.getServerSnapshot().rows, [])
  assert.equal(shop.observers(), 0)
})

test('a reset during the busy notification cannot dispatch even if the owner reuses the same frame', async () => {
  const first = cart()
  const calls = []
  const shop = remoteChannel(first, (msg) => { calls.push(msg) })
  const c = shop.controller
  const before = c.getSnapshot().actions[0]
  let reset = false
  c.watch((v) => {
    if (v.busy && !reset) {
      reset = true
      shop.reset()
      shop.update(first)
    }
  })
  await assert.rejects(c.send(before), { code: 'STALE_VIEW' })
  assert.deepEqual(calls, [])
  assert.notEqual(c.getSnapshot().actions[0], before)
  await assert.rejects(c.send(before), { code: 'STALE_VIEW' })
  assert.deepEqual(calls, [])
  shop.end()
})

test('repeated resets forget earlier frames and offers but accept fresh ones at the same revision', async () => {
  const first = cart(), second = cart(56000), next = cart()
  const sent = []
  const shop = remoteChannel(first, (msg) => {
    sent.push(msg.action)
    const done = cart(56000, 'two')
    shop.update(done)
    return done
  })
  const c = shop.controller
  const slow = c.changes()
  shop.reset()
  shop.update(second)
  shop.reset()
  for (const old of [first, second]) {
    shop.update(old)
    shop.update({ ...old, actions: [...old.actions] })
    assert.deepEqual(c.getSnapshot().rows, [])
    assert.deepEqual(c.getServerSnapshot().actions, [])
  }
  assert.deepEqual((await slow.next()).value.rows, [])
  shop.update(next)
  assert.equal(c.getSnapshot(), next)
  for (const old of [first, second])
    await assert.rejects(c.send(old.actions[0]), { code: 'STALE_VIEW' })
  await c.send(next.actions[0])
  assert.deepEqual(sent, ['market.adjust'])
  await slow.return()
  shop.end()
})

for (const outcome of ['EXPIRED', 'FORBIDDEN', 'CLOSED', 'registration failed']) {
  test('app opening releases every earlier subscription on ' + outcome + ' during attachment', async () => {
    const lifetime = new AbortController()
    const listeners = new Set()
    const closed = [], registered = []
    function opener(key) {
      return () => {
        let frame = cart()
        return {
          controller: {
            getSnapshot: () => frame,
            send: assert.fail,
            subscribe(notify) {
              registered.push(key)
              if (key === 'second') {
                if (outcome === 'registration failed') throw Error(outcome)
                if (outcome === 'CLOSED') lifetime.abort()
                else {
                  frame = { ...frame, revision: '', code: outcome, rows: [], actions: [] }
                  notify()
                }
              }
              listeners.add(notify)
              return () => listeners.delete(notify)
            },
          },
          close() { closed.push(key) },
        }
      }
    }
    const opening = openApp({ first: opener('first'), second: opener('second'), third: opener('third') }, lifetime)
    await assert.rejects(opening, outcome === 'registration failed' ? /registration failed/ : { code: outcome })
    assert.equal(listeners.size, 0)
    assert.deepEqual(closed, ['first', 'second', 'third'])
    assert.deepEqual(registered, ['first', 'second'])
  })
}

test('a failing external unsubscribe cannot interrupt shutdown of the other owners or readers', async (t) => {
  const messages = []
  t.mock.method(console, 'error', (value) => messages.push(value))
  const shop = remoteChannel(cart())
  const other = remoteChannel(cart())
  const external = {
    ...other.controller,
    getSnapshot: () => other.controller.getSnapshot(),
    subscribe() {
      return () => { throw Error('customer') }
    },
  }
  const app = await openApp({
    other: () => ({ controller: external, close: () => other.end() }),
    shop: () => ({ controller: shop.controller, close: () => shop.end() }),
  })
  const before = app.controller.changes()
  await app.close()
  assert.deepEqual((await before.next()).value, {})
  assert.equal((await before.next()).done, true)
  assert.equal(shop.observers(), 0)
  assert.deepEqual(other.controller.getSnapshot().rows, [])
  assert.deepEqual(messages, ['kkwari subscriber failed'])
})

test('a revocation inside recovery guidance cannot register a confirmation on a dead task', async () => {
  const guidance = recoveryFor(['market.status'])
  let receipt
  const shop = remoteChannel(cart(), () => {
    const lost = {
      ...cart(31000, 'uncertain'),
      code: 'TRANSPORT',
      actions: [{ action: 'market.status', access: 'read', inputSchema: { required: [] } }],
    }
    shop.update(lost)
    return lost
  })
  const { controller } = trackReceipts(shop, (result) => {
    receipt = result
    shop.end('EXPIRED')
    return guidance(result)
  })
  await assert.rejects(controller.send(controller.getSnapshot().actions[0]), { code: 'EXPIRED' })
  assert.equal(await confirmed(receipt), false)
  assert.deepEqual(controller.getServerSnapshot().rows, [])
  assert.equal(shop.observers(), 0)
})
