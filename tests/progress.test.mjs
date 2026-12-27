import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as turn } from 'node:timers/promises'
import { channel, viewProtocol } from '../runtime/controller.mjs'
import { synchronize } from '../runtime/session.mjs'
import { timedRealtime } from '../adapters/realtime.mjs'
import { streamProtocol } from '../runtime/stream.mjs'

// A gate is one read, already started at the origin. Test changes are driven
// by ordering the callbacks explicitly, independent of wall-clock latencies.
async function stream(t) {
  const requests = [],
    consumed = [],
    calls = []
  let online,
    step = 0,
    sequence = 1,
    paused = false,
    sorted = false,
    prepared
  const view = () => ({
    protocol: viewProtocol,
    lang: 'ko',
    revision: 'r' + ++step,
    columns: [],
    rows: [{ sequence, paused, sorted }],
    busy: false,
    actions: [
      ...(paused
        ? [{ action: 'resume', access: 'read' }]
        : [
            { action: 'refresh', access: 'read' },
            { action: 'pause', access: 'local' },
          ]),
      { action: 'sort', access: 'local' },
      { action: 'save', access: 'write' },
    ],
  })
  const source = channel(view(), async ({ action }) => {
    calls.push(action)
    if (action === 'refresh' && calls.length > 1) {
      assert.ok(prepared)
      consumed.push(prepared.id)
      sequence = prepared.sequence
    } else if (action === 'sort') sorted = !sorted
    else if (action === 'pause') paused = true
    else if (action === 'resume') paused = false
    const next = view()
    if (prepared?.code) next.code = prepared.code
    source.commit(next)
    return next
  })
  const job = await synchronize(
    { controller: source.controller, close: () => source.end() },
    { open: 'refresh', refresh: 'refresh' },
    {
      follow(_, __, status) {
        online = status
      },
      prepare(action) {
        assert.equal(action, 'refresh')
        const request = Promise.withResolvers()
        const id = requests.length + 1
        requests.push((seq, before = () => {}, code) =>
          request.resolve(async (consume) => {
            before()
            if (seq === undefined) return
            prepared = { id, sequence: seq, code }
            try {
              return await consume()
            } finally {
              prepared = undefined
            }
          }),
        )
        return request.promise
      },
    },
  )
  t.after(job.close)
  const { controller } = job
  const offer = (name) => controller.getSnapshot().actions.find((a) => a.action === name)
  return {
    ...job,
    online,
    calls,
    consumed,
    requests,
    offer,
    current: () => controller.getSnapshot().rows[0],
    send: (name) => controller.send(offer(name)),
  }
}

test('continuous hints advance a verified view after at most one skipped read and never unlock a stale write', async (t) => {
  const s = await stream(t)
  const old = s.offer('save')
  const seen = []
  t.after(
    s.controller.watch(({ rows, actions }) => {
      if (rows.length)
        seen.push({ sequence: rows[0].sequence, write: actions.some((a) => a.access === 'write') })
    }),
  )
  s.hint(2)
  await turn()
  assert.equal(s.offer('save'), undefined)
  await assert.rejects(s.controller.send(old), { code: 'STALE_VIEW' })
  const start = seen.length
  for (let n = 2; n <= 12; n++) {
    // A complete newer observation is always available before the next
    // response is released. There is no idle period in which to catch up.
    assert.equal(s.requests.length, n - 1)
    s.hint(n + 1)
    s.hint(n) // an older notification must not make the read current again
    if (n === 3) await s.send('sort')
    s.requests.at(-1)(n)
    await turn()
    if (n === 2) assert.equal(s.current().sequence, 1)
    assert.ok(s.current().sequence >= n - 1, 'no progress by response ' + n)
    assert.equal(s.offer('save'), undefined)
  }
  assert.equal(s.current().sorted, true)
  assert.ok(seen.slice(start).every((item) => !item.write))
  assert.ok(seen.every(({ sequence }, i) => !i || sequence >= seen[i - 1].sequence))
  assert.equal(s.requests.length, 12)
  s.requests.at(-1)(13)
  await turn()
  assert.equal(s.current().sequence, 13)
  assert.ok(s.offer('save'))
  await assert.rejects(s.controller.send(old), { code: 'STALE_VIEW' })
  await s.send('save')
  assert.equal(s.calls.filter((call) => call === 'save').length, 1)
  assert.equal(s.requests.length, 12)
})

test('even with zero observers, a first isolated overtaken read never reaches the workflow', async (t) => {
  const s = await stream(t)
  s.hint(2)
  await turn()
  s.hint(3)
  s.requests[0](2)
  await turn()
  assert.deepEqual(s.consumed, [])
  assert.equal(s.offer('save'), undefined)
  s.requests[1](3)
  await turn()
  const reattached = []
  s.controller.watch((value) => reattached.push(value.rows[0].sequence))()
  assert.deepEqual(reattached, [3])
  assert.deepEqual(s.consumed, [2])
  assert.deepEqual(s.calls, ['refresh', 'refresh'])
})

test('interruptions discard the prior read and start a new coalescing window', async (t) => {
  const s = await stream(t)
  s.hint(2)
  await turn()
  s.hint(3)
  s.requests[0](2)
  await turn()
  s.online(false)
  s.hint(4)
  s.online(true)
  s.requests[1](3)
  await turn()
  s.hint(5)
  s.requests[2](4)
  await turn()
  assert.deepEqual(s.consumed, [])
  assert.equal(s.current().sequence, 1)
  assert.equal(s.offer('save'), undefined)
  s.requests[3](5)
  await turn()
  assert.deepEqual(s.consumed, [4])
  assert.equal(s.current().sequence, 5)
})

for (const beforeResume of [true, false]) {
  test(
    'pause invalidates a read even when its reply arrives ' + (beforeResume ? 'before' : 'after') + ' resume',
    async (t) => {
      const s = await stream(t)
      s.hint(2)
      await turn()
      const returned = await s.send('pause')
      assert.equal(returned.rows[0].paused, true)
      assert.deepEqual(s.calls, ['refresh', 'pause'])
      if (beforeResume) s.requests[0](2)
      await turn()
      assert.equal(s.requests.length, 1)
      assert.equal(s.current().paused, true)
      assert.equal(s.offer('save'), undefined)
      // The explicit resume does not yet cover the last hint. It must get
      // a fresh observation even when the previous target still matches.
      await s.send('resume')
      if (!beforeResume) s.requests[0](2)
      await turn()
      assert.deepEqual(s.consumed, [])
      assert.equal(s.requests.length, 2)
      s.requests[1](2)
      await turn()
      assert.deepEqual(s.consumed, [2])
      assert.equal(s.current().sequence, 2)
      assert.equal(s.current().paused, false)
      assert.ok(s.offer('save'))
    },
  )
}

test('a reconnect between selection and consumption cannot carry a prepared response across generations', async (t) => {
  const s = await stream(t)
  s.hint(2)
  await turn()
  s.requests[0](2, () => {
    s.online(false)
    s.online(true)
  })
  await turn()
  assert.deepEqual(s.consumed, [])
  assert.equal(s.requests.length, 2)
  s.requests[1](2)
  await turn()
  assert.deepEqual(s.consumed, [2])
  assert.equal(s.current().sequence, 2)
})

test('the first skipped observation does not reissue an unchanged local offer', async (t) => {
  const s = await stream(t)
  s.hint(2)
  await turn()
  const sort = s.offer('sort')
  s.hint(3)
  s.requests[0](2)
  await turn()
  assert.equal(s.offer('sort'), sort)
  await s.controller.send(sort)
  s.requests[1](3)
  await turn()
  assert.deepEqual(s.current(), { sequence: 3, paused: false, sorted: true })
})

test('a first hint received while paused fences writes without starting reads or blocking resume', async (t) => {
  const s = await stream(t)
  await s.send('pause')
  const stale = s.offer('save')
  assert.ok(stale)
  s.hint(2)
  await turn()
  assert.equal(s.offer('save'), undefined)
  await assert.rejects(s.controller.send(stale), { code: 'STALE_VIEW' })
  assert.equal(s.requests.length, 0)
  await s.send('resume')
  await turn()
  assert.equal(s.requests.length, 1)
  s.requests[0](2)
  await turn()
  assert.deepEqual(s.consumed, [1])
  assert.ok(s.offer('save'))
})

test('a superseding hint during consumption still drops one response, then makes progress', async (t) => {
  const s = await stream(t)
  s.hint(2)
  await turn()
  s.requests[0](2, () => s.hint(3))
  await turn()
  assert.deepEqual(s.consumed, [])
  s.requests[1](3, () => s.hint(4))
  await turn()
  assert.deepEqual(s.consumed, [2])
  assert.equal(s.current().sequence, 3)
  assert.equal(s.offer('save'), undefined)
  s.requests[2](4)
  await turn()
  assert.equal(s.current().sequence, 4)
  assert.ok(s.offer('save'))
})

test('a response that makes no progress waits before retrying and never enables a write', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const s = await stream(t)
  s.hint(2)
  await turn()
  s.hint(3)
  s.requests[0](2)
  await turn()
  const prior = s.offer('sort')
  s.hint(4)
  s.requests[1](1)
  await turn()
  assert.deepEqual(s.consumed, [2])
  assert.equal(s.offer('save'), undefined)
  // A new revision retires the old offer even at the same sequence and
  // with the same visible controls.
  assert.ok(s.offer('sort'))
  await assert.rejects(s.controller.send(prior), { code: 'STALE_VIEW' })
  t.mock.timers.tick(999)
  await turn()
  assert.equal(s.requests.length, 2)
  t.mock.timers.tick(1)
  await turn()
  assert.equal(s.requests.length, 3)
  s.requests[2](4)
  await turn()
  assert.equal(s.current().sequence, 4)
  assert.ok(s.offer('save'))
})

test('a preparation that returns without delivering a fact cannot spin the queue', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const s = await stream(t)
  s.hint(2)
  await turn()
  s.requests[0]()
  await turn()
  assert.equal(s.requests.length, 1)
  assert.equal(s.offer('save'), undefined)
  t.mock.timers.tick(1000)
  await turn()
  assert.equal(s.requests.length, 2)
})

test('synchronous revocation while publishing the fence prevents a new read', async (t) => {
  const s = await stream(t)
  s.controller.watch(({ revision }) => {
    if (revision.endsWith('.pending')) s.close('FORBIDDEN')
  })
  s.hint(2)
  await turn()
  assert.deepEqual(s.controller.getSnapshot().rows, [])
  assert.equal(s.requests.length, 0)
})

for (const invalid of [1, '4', 4294967296]) {
  test('a successful refresh cannot publish an invalid sequence of ' + JSON.stringify(invalid), async (t) => {
    const s = await stream(t)
    s.hint(2)
    await turn()
    s.requests[0](2)
    await turn()
    const seen = []
    t.after(
      s.controller.watch(({ rows }) => {
        if (rows.length) seen.push(rows[0].sequence)
      }),
    )
    s.hint(3)
    await turn()
    s.requests[1](invalid)
    await turn()
    assert.equal(s.controller.getSnapshot().code, 'INVALID_RESPONSE')
    assert.deepEqual(s.controller.getSnapshot().actions, [])
    assert.ok(seen.every((n) => n === 2))
    assert.equal(s.requests.length, 2)
  })
}

test('a failed refresh may preserve the last verified row and offer a read, never a write', async (t) => {
  const s = await stream(t)
  s.hint(2)
  await turn()
  s.requests[0](1, undefined, 'TRANSPORT')
  await turn()
  assert.equal(s.controller.getSnapshot().code, 'TRANSPORT')
  assert.equal(s.current().sequence, 1)
  assert.ok(s.offer('refresh'))
  assert.equal(s.offer('save'), undefined)
})

test('the live replica can resume a paused workflow after reconnecting at a higher watermark', async (t) => {
  const s = await stream(t)
  await s.send('pause')
  let seq = 0
  const replica = await timedRealtime({
    retries: 0,
    connect(link) {
      const stop = s.controller.watch((view) => {
        if (view.revision)
          link.packet(JSON.stringify({ protocol: streamProtocol, id: 'pulse', kind: 'view', seq: ++seq, view }))
      })
      link.signal.addEventListener('abort', stop, { once: true })
      return () => assert.fail('unexpected transmission')
    },
  })
  t.after(replica.close)
  s.online(false)
  const offline = replica.controller.getSnapshot()
  assert.deepEqual(offline.actions.map((a) => a.action), ['sort'])
  s.hint(2)
  s.online(true)
  const live = replica.controller.getSnapshot()
  assert.equal(live.code, undefined)
  assert.notEqual(live.revision, offline.revision)
  assert.deepEqual(live.actions.map((a) => a.action), ['resume', 'sort'])
  assert.equal(replica.inspect().connected, true)
  assert.equal(s.requests.length, 0)
})

test('a fresh local offer is usable after reconnect while the old transport drains', async (t) => {
  const s = await stream(t)
  s.hint(2)
  await turn()
  s.online(false)
  const old = s.offer('sort')
  s.online(true)
  await assert.rejects(s.controller.send(old), { code: 'STALE_VIEW' })
  await s.send('sort')
  assert.equal(s.current().sorted, true)
  assert.equal(s.offer('save'), undefined)
  s.requests[0](2)
  await turn()
  assert.deepEqual(s.consumed, [])
  s.requests[1](2)
  await turn()
  assert.deepEqual(s.consumed, [2])
  assert.equal(s.current().sorted, true)
})
