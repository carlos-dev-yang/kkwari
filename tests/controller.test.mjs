import test from 'node:test'
import assert from 'node:assert/strict'
import { channel, viewProtocol, remoteChannel, compose } from '../runtime/controller.mjs'
import { openApp } from '../runtime/app.mjs'

const frame = (n) => ({
  protocol: viewProtocol,
  lang: 'ko',
  revision: 'a.' + n,
  rows: [{ n }],
  columns: [],
  actions: [{ action: 'x.run', access: 'write' }],
  busy: false,
})
test('zero readers, immediate watch, duplicate callbacks, React notify and reentrant update', () => {
  const { controller: c, update, end } = channel(frame(0))
  update(frame(1))
  const seen = [],
    observer = (v) => seen.push(v.revision),
    cancel = new AbortController()
  const off = c.watch(observer)
  c.watch(observer, { signal: cancel.signal })
  const react = []
  const unreact = c.subscribe(() => react.push(c.getSnapshot().revision))
  assert.deepEqual(react, [])
  update(frame(2))
  off()
  off()
  update(frame(3))
  cancel.abort()
  update(frame(4))
  assert.deepEqual(seen, ['a.1', 'a.1', 'a.2', 'a.2', 'a.3'])
  assert.deepEqual(react, ['a.2', 'a.3', 'a.4'])
  unreact()
  const b = []
  c.watch((v) => {
    if (v.revision === 'a.5') update(frame(6))
  })
  c.watch((v) => b.push(v.revision))
  update(frame(5))
  assert.deepEqual(b, ['a.4', 'a.5', 'a.6'])
  end('FORBIDDEN')
  assert.equal(c.getSnapshot(), c.getServerSnapshot())
  assert.deepEqual(c.getSnapshot().rows, [])
  const late = []
  c.watch((v) => late.push(v.code))
  assert.deepEqual(late, ['FORBIDDEN'])
  update(frame(7))
  assert.equal(c.getSnapshot().code, 'FORBIDDEN')
})
test('a failing observer cannot affect publication. Revocation during delivery suppresses pending data', () => {
  const { controller: c, update, end } = channel(frame(0))
  const seen = []
  const old = console.error,
    warnings = []
  console.error = (...msg) => warnings.push(msg)
  try {
    c.watch((v) => {
      if (v.revision === 'a.1') throw Error('payload must not leak')
    })
    c.watch((v) => {
      if (v.revision === 'a.2') {
        update(frame(3))
        end('FORBIDDEN')
      }
    })
    c.watch((v) => seen.push(v.revision))
    update(frame(1))
    update(frame(2))
    assert.deepEqual(seen, ['a.0', 'a.1', ''])
    assert.equal(warnings.length, 1)
    assert.doesNotMatch(String(warnings), /payload/)
  } finally {
    console.error = old
  }
})
test('latest-only async reader, one outstanding next, cancellation and terminal purge', async () => {
  const { controller: c, update, end } = channel(frame(0))
  const a = c.changes()
  assert.equal((await a.next()).value.revision, 'a.0')
  const next = a.next()
  await assert.rejects(a.next(), { code: 'BUSY' })
  update(frame(1))
  assert.equal((await next).value.revision, 'a.1')
  for (let i = 2; i <= 3000; i++) update(frame(i))
  assert.equal((await a.next()).value.revision, 'a.3000')
  const abort = new AbortController(),
    b = c.changes({ signal: abort.signal })
  await b.next()
  const done = b.next()
  abort.abort()
  assert.equal((await done).done, true)
  update(frame(3001))
  end('FORBIDDEN')
  assert.equal((await a.next()).value.code, 'FORBIDDEN')
  assert.equal((await a.next()).done, true)
  const after = c.changes()
  assert.equal((await after.next()).value.code, 'FORBIDDEN')
  assert.equal((await after.next()).done, true)
})
test('no silent substitution of the latest snapshot for a missing command result', async () => {
  const bad = channel(frame(1), async () => {
    bad.update(frame(3))
  })
  await assert.rejects(bad.controller.send(bad.controller.getSnapshot().actions[0]), {
    code: 'INVALID_RESPONSE',
  })
  const c = channel(frame(1), async () => {
    const receipt = frame(2)
    c.update(receipt)
    c.update(frame(3))
    return receipt
  })
  const called = c.controller.getSnapshot().actions[0]
  const receipt = await c.controller.send(called)
  assert.equal(receipt.rows[0].n, 2)
  assert.ok(Object.isFrozen(receipt.rows[0]))
  assert.equal(c.controller.getSnapshot().rows[0].n, 3)
  await assert.rejects(c.controller.send(called), { code: 'STALE_VIEW' })
})
test('an open consumer can survive a reset without exposing an obsolete snapshot', async () => {
  const { controller: c, update, reset } = channel(frame(1))
  const seen = []
  c.watch((v) => seen.push(v.code ?? v.revision))
  const old = c.getSnapshot().actions[0],
    pending = c.changes()
  reset('RECONNECTING')
  assert.deepEqual(c.getServerSnapshot().rows, [])
  assert.deepEqual((await pending.next()).value.actions, [])
  update(frame(2))
  assert.deepEqual(seen, ['a.1', 'RECONNECTING', 'a.2'])
  await assert.rejects(c.send(old), { code: 'STALE_VIEW' })
  await pending.return()
})

test('a single app snapshot keeps two owners independent and purges the initial read on revocation', async () => {
  const release = Promise.withResolvers()
  const a = channel(frame(1), async () => {
    await release.promise
    const x = frame(2)
    a.update(x)
    return x
  })
  const b = channel(frame(1), async () => {
    const x = frame(3)
    b.update(x)
    return x
  })
  const app = compose({ one: a.controller, two: b.controller })
  const c = app.controller
  const seen = []
  c.watch((v) => seen.push([v.one?.revision, v.two?.revision]))
  const first = c.getSnapshot()
  const waiting = c.send(first.one.actions[0])
  assert.equal((await c.send(first.two.actions[0])).revision, 'a.3')
  await assert.rejects(c.send(first.two.actions[0]), { code: 'STALE_VIEW' })
  release.resolve()
  await waiting
  assert.deepEqual(seen, [
    ['a.1', 'a.1'],
    ['a.1', 'a.3'],
    ['a.2', 'a.3'],
  ])
  a.end('FORBIDDEN')
  assert.deepEqual(c.getServerSnapshot().one.rows, [])
  assert.equal(c.getSnapshot().two.revision, 'a.3')
  app.close()
  assert.deepEqual(c.getSnapshot(), {})
  b.update(frame(4))
  assert.deepEqual(c.getSnapshot(), {})
})

test('selection publishes only that task, keeps a stable reference and releases every terminal observation', async () => {
  const order = channel(frame(1)),
    clock = channel(frame(1))
  const app = compose({ order: order.controller, clock: clock.controller })
  let projections = 0
  const selected = app.controller.select((v) => {
    projections++
    return v.order ? { row: v.order.rows[0] } : null
  })
  const seen = []
  const orderOnly = app.controller.select((v) => v.order)
  const each = orderOnly.changes()
  const first = selected.getSnapshot()
  assert.equal(first, selected.getServerSnapshot())
  assert.equal(first, selected.getSnapshot())
  assert.ok(Object.isFrozen(first))
  assert.equal(projections, 1)
  assert.equal(orderOnly.send, undefined)
  orderOnly.watch((s) => seen.push(s?.revision))
  const notifications = []
  orderOnly.subscribe(() => notifications.push(orderOnly.getSnapshot()?.revision))
  for (let i = 2; i < 300; i++) clock.update(frame(i))
  assert.deepEqual(seen, ['a.1'])
  assert.deepEqual(notifications, [])
  assert.equal((await each.next()).value.revision, 'a.1')
  order.update(frame(2))
  assert.equal((await each.next()).value.revision, 'a.2')
  order.end('FORBIDDEN')
  assert.deepEqual(orderOnly.getServerSnapshot().rows, [])
  assert.equal((await each.next()).value.code, 'FORBIDDEN')
  app.close()
  assert.deepEqual(seen, ['a.1', 'a.2', '', undefined])
  assert.deepEqual(notifications, ['a.2', '', undefined])
  assert.deepEqual(await each.next(), { done: false, value: undefined })
  assert.equal((await each.next()).done, true)
  assert.equal(selected.getSnapshot(), null)
})
test('opening a group owns every child even when another opener fails or an abort races first render', async () => {
  const closed = []
  const task = (n) => async (signal) => {
    assert.equal(typeof signal.aborted, 'boolean')
    const owner = channel(frame(n))
    return {
      controller: owner.controller,
      close() {
        closed.push(n)
        owner.end()
      },
    }
  }
  const failed = Promise.withResolvers()
  const wait = Promise.withResolvers()
  const opening = openApp({
    first: task(1),
    second: async (signal) => {
      await wait.promise
      return task(2)(signal)
    },
    third: () => failed.promise,
  })
  failed.reject(new Error('failed to open'))
  await assert.rejects(opening, /failed to open/)
  assert.deepEqual(closed, [1])
  wait.resolve()
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(closed, [1, 2])
  const life = new AbortController()
  const app = await openApp({ first: task(3), second: task(4) }, { signal: life.signal })
  assert.equal(app.controller.getSnapshot().first.rows[0].n, 3)
  life.abort()
  await app.close()
  assert.deepEqual(closed, [1, 2, 3, 4])
  assert.deepEqual(app.controller.getSnapshot(), {})
  await assert.rejects(openApp({ third: task(5) }, { signal: life.signal }), { code: 'CLOSED' })
  assert.deepEqual(closed, [1, 2, 3, 4])
})

test('a disappearing row cannot survive a broken selector, even in an unread queue', async () => {
  const { controller: c, update, reset, end } = channel(frame(1))
  const row = c.select((v) => v.rows[0].n)
  const stream = row.changes(),
    seen = [],
    errors = []
  const old = console.error
  console.error = (...args) => errors.push(String(args))
  try {
    row.watch((n) => seen.push(n))
    reset()
    assert.equal(row.getSnapshot(), undefined)
    assert.equal(row.getServerSnapshot(), undefined)
    assert.deepEqual(await stream.next(), { done: false, value: undefined })
    update(frame(2))
    end('FORBIDDEN')
    assert.deepEqual(await stream.next(), { done: false, value: undefined })
    assert.equal((await stream.next()).done, true)
    assert.deepEqual(seen, [1, undefined, 2, undefined])
    assert.equal(errors.length, 2)
  } finally {
    console.error = old
  }
})
test('a promise rejected by an observer is isolated without leaking its message', async () => {
  const { controller: c, update, end } = channel(frame(0))
  const seen = [],
    errors = [],
    old = console.error
  console.error = (...args) => errors.push(String(args))
  try {
    c.watch(async () => {
      throw Error('sensitive observation')
    })
    c.watch((v) => seen.push(v.revision))
    update(frame(1))
    end()
    await new Promise(setImmediate)
    assert.deepEqual(seen, ['a.0', 'a.1', ''])
    assert.equal(errors.length, 3)
    assert.doesNotMatch(String(errors), /sensitive/)
  } finally {
    console.error = old
  }
})

test('a success notice belongs only to the submitted frame, even when controls and revision stay stable', async () => {
  let overtake = false
  function open() {
    const task = remoteChannel(frame(1), async () => {
      const submitted = frame(2)
      task.update(submitted)
      if (overtake) task.update({ ...submitted, rows: [{ n: 3 }] })
      return submitted
    })
    return task
  }
  const a = open(),
    b = open(),
    c = a.controller
  const app = compose({ a: c, b: b.controller })
  const result = await app.controller.send(c.getSnapshot().actions[0])
  assert.notEqual(result, c.getSnapshot())
  assert.equal(c.isCurrent(result), true)
  assert.equal(c.isCurrent({ ...result }), false)
  assert.equal(c.isCurrent(c.getSnapshot()), false)
  assert.equal(b.controller.isCurrent(result), false)
  await assert.rejects(c.send(result.actions[0]), { code: 'STALE_VIEW' })
  b.update(frame(3))
  assert.equal(app.controller.isCurrent(result), true)
  a.update({ ...c.getSnapshot(), rows: [{ n: 3 }] })
  assert.equal(c.isCurrent(result), false)
  assert.equal(app.controller.isCurrent(result), false)
  overtake = true
  const stale = await c.send(c.getSnapshot().actions[0])
  assert.equal(stale.revision, c.getSnapshot().revision)
  assert.equal(c.isCurrent(stale), false)
  overtake = false
  const before = await c.send(c.getSnapshot().actions[0])
  assert.equal(c.isCurrent(before), true)
  a.reset()
  a.update(frame(2))
  assert.equal(c.isCurrent(before), false)
  const end = await c.send(c.getSnapshot().actions[0])
  app.close()
  assert.equal(app.controller.isCurrent(end), false)
  assert.equal(c.isCurrent(end), true)
  a.end('FORBIDDEN')
  assert.equal(c.isCurrent(end), false)
  b.end()
})

// Local observers can act on a terminal frame immediately. No event-loop
// delay, reading a second snapshot or guessing when BUSY expires.
test('a synchronous follow-up on a newly committed offer is valid and cannot steal the previous receipt', async () => {
  const inputs = []
  const store = channel(frame(1), async (message) => {
    inputs.push(message.revision)
    const terminal = frame(inputs.length + 1)
    store.commit(terminal)
    return terminal
  })
  const c = store.controller
  let following
  const values = []
  c.watch((view) => {
    if (view.revision === 'a.2') following = c.send(view.actions[0])
  })
  c.watch((view) => values.push(view.revision))
  const first = await c.send(c.getSnapshot().actions[0])
  assert.equal(first.revision, 'a.2')
  const second = await following
  assert.equal(second.revision, 'a.3')
  assert.deepEqual(inputs, ['a.1', 'a.2'])
  assert.deepEqual(values, ['a.1', 'a.2', 'a.3'])
  assert.equal(c.isCurrent(first), false)
  assert.equal(c.isCurrent(second), true)
})

for (const outcome of ['unchanged', 'advanced', 'closed', 'failed']) {
  test('during local commit one follow-up is bound to its original input and offer: ' + outcome, async () => {
    const hold = Promise.withResolvers()
    const received = []
    const channelOwner = channel(frame(1), async ({ input }) => {
      received.push(input)
      const confirmed = frame(received.length + 1)
      channelOwner.commit(confirmed)
      if (received.length === 1) await hold.promise
      return confirmed
    })
    const c = channelOwner.controller
    const first = c.getSnapshot().actions[0]
    const call = c.send(first, { item: 1 }).then(
      (v) => v.revision,
      (e) => e.code,
    )
    const offer = c.getSnapshot().actions[0]
    const payload = { item: 2 }
    await assert.rejects(c.send(first), { code: 'STALE_VIEW' })
    const follow = c.send(offer, payload).then(
      (v) => v.revision,
      (e) => e.code,
    )
    payload.item = 99
    await assert.rejects(c.send(offer), { code: 'BUSY' })
    assert.deepEqual(received, [{ item: 1 }])
    if (outcome === 'advanced') channelOwner.update(frame(9))
    if (outcome === 'closed') channelOwner.end('FORBIDDEN')
    if (outcome === 'failed') hold.reject({ code: 'TRANSPORT' })
    else hold.resolve()
    assert.equal(
      await call,
      { unchanged: 'a.2', advanced: 'a.2', closed: 'FORBIDDEN', failed: 'TRANSPORT' }[outcome],
    )
    assert.equal(
      await follow,
      { unchanged: 'a.3', advanced: 'STALE_VIEW', closed: 'FORBIDDEN', failed: 'STALE_VIEW' }[outcome],
    )
    assert.deepEqual(received, outcome === 'unchanged' ? [{ item: 1 }, { item: 2 }] : [{ item: 1 }])
  })
}

test('renderer attachment diagnostics settle without a timer or an additional reader', async () => {
  const changes = []
  const state = remoteChannel(
    { revision: 'first' },
    () => {},
    (v) => changes.push(v),
  )
  const off = state.controller.watch(() => {})
  const other = state.controller.subscribe(() => {})
  assert.equal(state.observers(), 2)
  await Promise.resolve()
  assert.deepEqual(changes, [2])
  off()
  off()
  await Promise.resolve()
  assert.deepEqual(changes, [2, 1])
  other()
  await Promise.resolve()
  assert.deepEqual(changes, [2, 1, 0])
  state.end()
  assert.equal(state.observers(), 0)
})

test('a composite reader has independent lifetimes and zero listeners do not stop synchronization', async () => {
  const sizes = []
  const state = (n) => ({ revision: String(n), rows: [{ n }], actions: [], busy: false })
  const a = remoteChannel(state(1), () => {}),
    b = remoteChannel(state(1), () => {})
  const { controller: c, close } = compose({ a: a.controller, b: b.controller }, (n) => sizes.push(n))
  const s = c.select((v) => v.a)
  const values = []
  const cancel = s.watch((v) => values.push(v?.rows[0].n))
  await Promise.resolve()
  b.update(state(2))
  assert.deepEqual(values, [1])
  cancel()
  await Promise.resolve()
  a.update(state(3))
  b.update(state(4))
  const stop = c.watch((v) => {
    if (v.a) values.push(v.a.rows[0].n, v.b.rows[0].n)
  })
  await Promise.resolve()
  assert.deepEqual(values, [1, 3, 4])
  close()
  stop()
  await Promise.resolve()
  assert.deepEqual(sizes, [1, 0, 1, 0])
  assert.equal(a.observers() + b.observers(), 0)
  assert.deepEqual(c.getSnapshot(), {})
})
