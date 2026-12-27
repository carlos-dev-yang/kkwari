import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { demo, until, send, offer, row } from './helper.mjs'
import { compose } from '../../runtime/controller.mjs'
const counts = (c) => row(c).works.map((w) => w.votes)
const totals = (n, ...cs) => until(() => cs.every((c) => row(c)?.total === n), 'all show ' + n + ' votes')
const blocked = (code) => (e) => e.code === code
for (const target of ['native', 'wasm'])
  for (const upstream of ['ws', 'sse']) {
    test(
      target +
        ' / Go ' +
        upstream +
        ' : two real transports, five roles, zero readers, retained controls, simultaneous votes and reset',
      async (t) => {
        const { events, logs, connect, db, count } = await demo(t, { target, upstream })
        const [a, b, c, host, wall] = await Promise.all([
          connect('seoyun', 'ws'),
          connect('daon', 'sse'),
          connect('seoyeon', 'ws'),
          connect('curator', 'sse'),
          connect('wall', 'ws'),
        ])
        // A and the wall have no UI, neither subscribe nor snapshot until a frame
        // has been delivered after the first operation.
        await send(b, 'cast', { sku: 'coast' })
        await until(
          () => ['wall', 'seoyun'].every((actor) => logs.some((e) => e.actor === actor && e.source === 2)),
          'zero listeners',
        )
        const seen = []
        const off = a.watch((v) => seen.push(v.rows[0].sequence))
        assert.deepEqual(seen, [2])
        off()
        const kept = offer(a, 'cast')
        await send(c, 'cast', { sku: 'blue' })
        await until(() => logs.some((e) => e.actor === 'seoyun' && e.source === 3), 'unmounted')
        a.watch((v) => seen.push(v.rows[0].sequence))()
        assert.deepEqual(seen, [2, 3])
        assert.equal(kept, offer(a, 'cast'))
        await a.send(kept, { sku: 'blue' })
        await totals(3, a, b, c, wall, host)
        for (const ctl of [a, b, c, host, wall]) {
          assert.deepEqual(counts(ctl), [2, 1, 0])
          assert.deepEqual(
            row(ctl).works.map((x) => x.percent),
            [67, 33, 0],
          )
          assert.doesNotMatch(
            JSON.stringify(ctl.getSnapshot()),
            /nextReference|Bearer |galleryKeys|requestId/,
          )
        }
        assert.equal(count('seoyun'), 1)
        assert.equal(Object.hasOwn(row(wall), 'choice'), false)
        assert.equal(Object.hasOwn(row(host), 'choice'), false)
        assert.equal(offer(host, 'cast'), undefined)
        assert.equal(offer(a, 'finish'), undefined)
        assert.equal(offer(wall, 'cast'), undefined)
        assert.deepEqual(
          [a, b, c].map((c) => row(c).choice),
          ['blue', 'coast', 'blue'],
        )
        await assert.rejects(a.send(kept, { sku: 'sun' }), blocked('STALE_VIEW'))
        await assert.rejects(a.send(offer(b, 'cast'), { sku: 'sun' }), blocked('STALE_VIEW'))
        await assert.rejects(send(a, 'cast', { sku: 'blue' }), blocked('NOT_ALLOWED'))
        await assert.rejects(
          send(a, 'cast', { sku: 4 }),
          (e) => e.code === 'INVALID_TYPE' && e.path === '$.input.sku',
        )
        await assert.rejects(send(a, 'cast', { sku: 'ghost' }), blocked('INVALID_INPUT'))
        assert.equal(db().Receipts.length, 3)
        await send(b, 'cast', { sku: 'sun' })
        await until(() => row(wall).sequence === 5, 'a moved vote')
        assert.deepEqual(counts(wall), [2, 0, 1])
        assert.equal(db().Receipts.length, 4)
        // Two simultaneous changes while the same two task observers are on screen.
        const app = compose({ voter: a, report: wall })
        t.after(app.close)
        const snapshot = app.controller.getSnapshot()
        const moved = app.controller.send(
          snapshot.voter.actions.find((a) => a.action === 'gallery.cast'),
          { sku: 'coast' },
        )
        await Promise.all([moved, send(b, 'cast', { sku: 'blue' })])
        await until(() => app.controller.getSnapshot().report.rows[0].sequence === 7, 'composed observer')
        assert.deepEqual(counts(wall), [2, 1, 0])
        const old = offer(a, 'cast')
        await send(host, 'finish')
        await until(() => [a, b, c, wall].every((c) => !row(c).open), 'close for everyone')
        assert.equal(row(wall).leaders, 1)
        assert.equal(row(wall).works[0].leader, true)
        assert.equal(offer(a, 'cast'), undefined)
        assert.equal(offer(host, 'timer'), undefined)
        await send(host, 'next')
        await until(() => [a, b, c, wall].every((c) => row(c).round === 2), 'new round')
        await assert.rejects(a.send(old, { sku: 'sun' }), blocked('STALE_VIEW'))
        assert.deepEqual(counts(wall), [0, 0, 0])
        assert.equal(row(a).choice, 'none')
        assert.deepEqual(db().Votes, {})
        assert.equal(db().Receipts.length, 8)
        assert.equal(events.filter((e) => e.type === 'request').length, 8)
        assert.ok(events.some((e) => e.type === 'rust' && e.target === target && e.phase === 'galleryReady'))
        assert.ok(events.filter((e) => e.type === 'source').every((e) => e.transport === upstream))
      },
    )
  }

for (const transport of ['ws', 'sse']) {
  test(
    transport + ' : delay my settlement until a newer confirmed publication has crossed both links',
    async (t) => {
      const release = Promise.withResolvers(),
        submitted = Promise.withResolvers()
      const { connect, db, logs } = await demo(t, {
        beforeResult: (actor) => {
          if (actor === 'seoyun') {
            submitted.resolve()
            return release.promise
          }
        },
      })
      try {
        const a = await connect('seoyun', transport)
        const b = await connect('daon', transport === 'ws' ? 'sse' : 'ws')
        const c = await connect('seoyeon', 'ws')
        await send(c, 'cast', { sku: 'coast' })
        await totals(1, a, b)
        const seen = []
        a.watch((v) => {
          // Availability can change without a new backend observation.
          if (v.revision && seen.at(-1) !== v.rows[0].total) seen.push(v.rows[0].total)
        })
        const operation = send(a, 'cast', { sku: 'blue' })
        await submitted.promise
        await totals(2, a, b)
        await send(b, 'cast', { sku: 'sun' })
        await totals(3, a)
        assert.deepEqual(seen, [1, 2, 3])
        assert.equal(a.getSnapshot().busy, true)
        assert.deepEqual(a.getSnapshot().actions, [])
        release.resolve()
        const actual = await operation
        assert.equal(actual.rows[0].total, 2)
        assert.equal(a.getSnapshot().busy, false)
        assert.ok(offer(a, 'cast'))
        assert.equal(row(a).total, 3)
        assert.deepEqual(seen, [1, 2, 3])
        const result = logs.find((e) => e.kind === 'result' && e.actor === 'seoyun')
        assert.ok(result.at < result.seq - 1)
        assert.ok(
          logs.some(
            (e) =>
              e.actor === 'seoyun' && e.kind === 'view' && e.seq === result.at && e.settles === result.call,
          ),
        )
        assert.equal(db().Receipts.filter((x) => x.Actor === 'seoyun').length, 1)
      } finally {
        release.resolve()
      }
    },
  )
  test(
    transport + ' : drop a committed write response, look up only once and keep the confirmed state',
    async (t) => {
      const { connect, db, events } = await demo(t, {
        upstream: transport,
        intercept: ({ action }) => {
          if (action === 'gallery.cast') throw Error('lost reply')
        },
      })
      const a = await connect('seoyun', transport)
      const r = await send(a, 'cast', { sku: 'coast' })
      assert.equal(r.rows[0].choice, 'coast')
      assert.equal(db().Receipts.length, 1)
      assert.deepEqual(
        events.filter((e) => e.type === 'request').map((e) => e.action),
        ['gallery.cast', 'gallery.status'],
      )
    },
  )
  test(
    transport + ' : disconnect between commit and acknowledgement, reconnect, reject old offers, revoke',
    async (t) => {
      const release = Promise.withResolvers(),
        committed = Promise.withResolvers()
      const { connect, logs, disconnect, revoke, events, db } = await demo(t, {
        upstream: transport,
        beforeResult: () => {
          committed.resolve()
          return release.promise
        },
      })
      try {
        const a = await connect('seoyun', transport)
        const held = offer(a, 'cast')
        const cmd = a.send(held, { sku: 'sun' })
        await committed.promise
        disconnect('seoyun')
        await assert.rejects(cmd, blocked('RESULT_UNKNOWN'))
        assert.deepEqual(a.getSnapshot().rows, [])
        assert.deepEqual(a.getServerSnapshot().actions, [])
        release.resolve()
        await until(() => logs.some((e) => e.generation === 2 && e.kind === 'view'), 'new session')
        assert.equal(row(a).choice, 'sun')
        assert.equal(db().Receipts.length, 1)
        await assert.rejects(a.send(held, { sku: 'blue' }), blocked('STALE_VIEW'))
        const stream = a.changes()
        revoke('seoyun')
        await until(() => a.getSnapshot().code === 'FORBIDDEN', 'cleared on revoke')
        assert.deepEqual((await stream.next()).value.rows, [])
        assert.equal((await stream.next()).done, true)
        assert.equal(events.filter((e) => e.type === 'request').length, 1)
      } finally {
        release.resolve()
      }
    },
  )
  test(transport + ' : expiry is final, not a reconnectable outage', async (t) => {
    const { connect, logs } = await demo(t, { ttl: 600 })
    const c = await connect('daon', transport)
    await until(() => c.getSnapshot().code === 'EXPIRED', 'terminal expiry')
    assert.deepEqual(c.getServerSnapshot().rows, [])
    assert.equal(logs.filter((e) => e.kind === 'retry').length, 0)
  })
}
test('a running server clock advances all surfaces without polling and does not expire controls on every tick', async (t) => {
  const { connect, events, db } = await demo(t)
  const a = await connect('seoyun', 'ws'),
    b = await connect('daon', 'sse'),
    host = await connect('curator', 'sse'),
    wall = await connect('wall', 'sse')
  await send(host, 'timer', { seconds: 5 })
  await until(() => row(b).timed && row(a).timed, 'countdown')
  const held = offer(b, 'cast')
  await until(() => row(b).remaining <= 4, 'a real second')
  await Promise.all([send(a, 'cast', { sku: 'blue' }), b.send(held, { sku: 'sun' })])
  await until(() => [a, b, host, wall].every((c) => !row(c).open), 'server deadline', 9000)
  assert.equal(offer(b, 'cast'), undefined)
  assert.equal(row(host).remaining, 0)
  assert.equal(row(wall).leaders, 2)
  assert.deepEqual(
    row(wall).works.map((w) => w.leader),
    [true, false, true],
  )
  assert.equal(events.filter((e) => e.type === 'request').length, 3)
  assert.equal(db().Open, false)
  await send(host, 'next')
  await send(host, 'finish')
  assert.equal(row(host).leaders, 0)
  assert.equal(row(host).total, 0)
})

test('socket and SSE resist origin, role, path, transport and raw byte confusion', async (t) => {
  const { urls, events, db } = await demo(t)
  const origin = urls.seoyun
  for (const [path, headers] of [
    ['/vote/view/stream', {}],
    ['/vote/view/stream', { origin: urls.daon }],
    ['/vote/view/stream', { origin, 'sec-fetch-site': 'cross-site' }],
    ['/vote/view/stream?actor=curator', { origin }],
    ['/host/view/stream', { origin }],
  ]) {
    const res = await fetch(origin + path, {
      headers: { accept: 'text/event-stream', ...headers },
      signal: AbortSignal.timeout(3000),
    })
    assert.ok([403, 404].includes(res.status), path)
  }
  function ws(site = origin, path = '/vote/view/socket', sub = 'relay.stream.2') {
    return new WebSocket(origin.replace('http', 'ws') + path, sub, { origin: site })
  }
  for (const x of [
    ws(urls.daon),
    ws('null'),
    ws(origin, undefined, 'relay.stream.1'),
    ws(origin, '/host/view/socket'),
  ]) {
    x.on('error', () => {})
    await assert.rejects(once(x, 'open'), /403/)
  }
  assert.deepEqual(events, [])
  const sock = ws()
  const get = async () => JSON.parse(String((await once(sock, 'message'))[0]))
  t.after(() => sock.terminate())
  const { view, id, protocol } = await get()
  const command = {
    protocol,
    call: 1,
    action: 'gallery.cast',
    revision: view.revision,
    input: { sku: 'blue' },
  }
  const cross = await fetch(origin + '/vote/view/intent', {
    method: 'POST',
    headers: { origin, 'x-relay-view': id, 'content-type': 'application/json' },
    body: JSON.stringify(command),
  })
  assert.equal(cross.status, 403)
  sock.send(JSON.stringify({ ...command, actor: 'curator' }))
  assert.equal((await get()).path, '$.actor')
  sock.send(JSON.stringify({ ...command, call: 2, action: 'gallery.finish', input: {} }))
  assert.equal((await get()).code, 'NOT_ALLOWED')
  sock.send(JSON.stringify({ ...command, call: 3 }).replace('"sku":"blue"', '"sku":"blue","sk\\u0075":"sun"'))
  assert.equal((await get()).kind, 'end')
  assert.equal(db().Receipts.length, 0)
  assert.equal(events.filter((e) => e.type === 'request').length, 0)
})
