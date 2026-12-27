import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { engines, active, manifest } from '../node/cores.mjs'
import { openLab, sandbox, noWait } from '../node/lab.mjs'
import { createHost } from '../runtime/host.mjs'
import { connect } from '../runtime/client.mjs'
import { bind } from '../adapters/web.mjs'
import { bookingService, owner, failure } from '../backend/booking.mjs'

const pool = engines()
after(() => pool.close())
const book = { workshopId: 'ws-7', quantity: 1 }
const targetId = { workshopId: 'ws-7' }
const opts = { scope: 'review', profile: active }

for (const target of ['native', 'wasm']) {
  test(target + ' distinguishes a broken fixture from an uncertain network request', async () => {
    const host = createHost({
      core: pool.create(target),
      wait: noWait,
      strictEffects: true,
      perform() {
        throw new Error('local fixture detail')
      },
    })
    const session = await connect(host, opts)
    try {
      await assert.rejects(session.dispatch('workshop.read', targetId), {
        code: 'FIXTURE_FAILED',
        message: 'FIXTURE_FAILED',
      })
    } finally {
      await session.close()
    }
  })

  test(target + ' preserves read identity, publishes atomically and rejects stale closures', async () => {
    const { session, fixture } = await openLab(pool, { target, scope: 'review' })
    const phases = [],
      revisions = [],
      seats = []
    const off = session.watch((v) => {
      phases.push(v.phase)
      revisions.push(v.stamp.revision)
    })
    session.watch(
      (s) => seats.push(s),
      (v) => v.workshop?.remainingSeats,
    )
    try {
      const ready = await session.dispatch('workshop.read', targetId)
      assert.equal(ready, session.read())
      assert.ok(Object.isFrozen(ready.workshop))
      assert.throws(() => {
        ready.workshop.remainingSeats = 100
      }, TypeError)
      assert.throws(() => ready.actions.push('unknown'), TypeError)
      const old = bind(session, 'reservation.prepare', book)
      const pending = await old.run()
      assert.notEqual(pending, ready)
      await assert.rejects(old.run(), { code: 'STALE_VIEW' })
      const approve = bind(session, 'reservation.confirm')
      const decline = bind(session, 'reservation.decline')
      const first = approve.run()
      await assert.rejects(decline.run(), { code: 'BUSY' })
      await first
      assert.deepEqual(phases, [
        'blank',
        'loading',
        'ready',
        'preparing',
        'awaitingConfirmation',
        'submitting',
        'confirmed',
      ])
      assert.deepEqual(revisions, [1, 2, 3, 4, 5, 6, 7])
      assert.deepEqual(seats, [undefined, 1, 0])
      assert.equal(fixture.stats().deductions, 1)
      off()
      await session.dispatch('reservation.status', targetId)
      assert.equal(phases.length, 7)
      assert.equal(fixture.stats().deductions, 1)
    } finally {
      await session.close()
    }
    assert.throws(() => session.read(), { code: 'CLOSED' })
  })

  test(
    target + ' drops in-flight responses after close without publishing or reissuing effects',
    async () => {
      let release, entered
      const started = new Promise((resolve) => {
        entered = resolve
      })
      const reply = new Promise((resolve) => {
        release = resolve
      })
      let count = 0
      const host = createHost({
        core: pool.create(target),
        perform: () => {
          count++
          entered()
          return reply
        },
      })
      const session = await connect(host, opts)
      const states = []
      session.watch((v) => states.push(v.phase))
      const send = session.dispatch('reservation.prepare', book)
      await started
      await session.close()
      release(failure('TRANSPORT'))
      await assert.rejects(send, { code: 'CLOSED' })
      assert.deepEqual(states, ['blank', 'loading'])
      assert.equal(count, 1)
    },
  )

  test(
    target + ' enforces declared inputs, unknown fields, incompatible profiles and exact permissions',
    async () => {
      const core = pool.create(target)
      const hello = { ...opts, type: 'open', generation: 'a' }
      assert.equal((await core.exchange({ ...hello, wireId: 'old' })).error, 'INCOMPATIBLE')
      assert.equal((await core.exchange({ ...hello, wireId: null })).error, 'INVALID_INPUT')
      assert.equal((await core.exchange({ ...hello, profile: { ...active, api: 8 } })).error, 'INCOMPATIBLE')
      assert.equal((await core.exchange({ ...hello, scope: 'ai' })).error, 'INVALID_INPUT')
      const opened = await core.exchange(hello)
      const { stamp } = opened.frame.view
      const send = (action, input) => core.exchange({ type: 'dispatch', stamp, action, input })
      for (const qty of [0, 2, -1, 1.1, '1', {}, null, Number.MAX_SAFE_INTEGER]) {
        assert.equal((await send('reservation.prepare', { ...book, quantity: qty })).error, 'INVALID_INPUT')
      }
      for (const key of [
        'approved',
        'token',
        'proposalId',
        'revision',
        'scope',
        'role',
        'operationId',
        'action',
        'url',
        '__proto__',
      ]) {
        assert.equal((await send('reservation.prepare', { ...book, [key]: 'bad' })).error, 'INVALID_INPUT')
      }
      for (const id of ['', 'a/b', 'x?', '한글', 'a'.repeat(65)])
        assert.equal((await send('workshop.read', { workshopId: id })).error, 'INVALID_INPUT')
      assert.equal((await send('reservation.confirm', {})).error, 'NOT_ALLOWED')
      assert.equal((await send('unknown', {})).error, 'INVALID_INPUT')
      assert.equal((await send('edition.quote', { copies: 11, inks: 0 })).error, 'INVALID_INPUT')
      assert.equal((await send('edition.quote', { copies: 11, inks: 2 })).frame.view.phase, 'quoted')
      await core.close()
    },
  )

  test(target + ' local calculation never touches a service, even for 500 sequential inputs', async () => {
    let hits = 0
    const { session } = await openLab(pool, {
      target,
      perform: () => {
        hits++
        throw new Error('I/O forbidden')
      },
    })
    try {
      for (let i = 1; i <= 500; i++) {
        const copies = ((i * 4799) % 10000) + 1
        const inks = (i % 4) + 1
        const { quote } = await session.dispatch('edition.quote', { copies, inks })
        const sheets = Math.floor((copies + 1) / 2) + inks * 5
        assert.equal(quote.totalKrw, inks * 3000 + sheets * (80 + inks * 40))
      }
      assert.equal(hits, 0)
    } finally {
      await session.close()
    }
  })

  test(target + ' concurrent subscription slots cannot mix identities or replies', async () => {
    await Promise.all(
      Array.from({ length: 32 }, async (_, i) => {
        const scope = i % 2 ? 'review' : 'propose'
        const { session, fixture } = await openLab(pool, { scope, target, initial: { now: 90000 + i } })
        try {
          const view = await session.dispatch('reservation.prepare', book)
          assert.equal(view.checkedAt, 90000 + i)
          if (scope === 'review') {
            fixture.configure({ drop: true })
            assert.equal((await session.dispatch('reservation.confirm')).phase, 'confirmed')
          } else {
            assert.equal(view.operation, undefined)
            await assert.rejects(session.dispatch('reservation.confirm'), { code: 'NOT_ALLOWED' })
          }
          assert.equal(fixture.stats().deductions, scope === 'review' ? 1 : 0)
        } finally {
          await session.close()
        }
      }),
    )
  })
}

test('subscription never regresses across generations or sequence numbers', async () => {
  const opened = { stamp: { generation: 'a', revision: 1, contract: 'c' }, phase: 'blank' }
  let publish
  const transport = {
    async send(_, fn) {
      publish = fn
      fn(opened)
    },
    close() {},
  }
  const client = await connect(transport, { ...opts, generation: 'a' })
  const phases = []
  client.watch((v) => phases.push(v.phase))
  const deliver = (revision, phase, generation = 'a') =>
    publish({ stamp: { ...opened.stamp, generation, revision }, phase })
  deliver(2, 'ready')
  deliver(1, 'blank')
  deliver(2, 'duplicate')
  deliver(100, 'foreign', 'b')
  deliver(3, 'confirmed')
  assert.deepEqual(phases, ['blank', 'ready', 'confirmed'])
  await client.close()
  deliver(5, 'late')
  assert.equal(phases.length, 3)
})

test('contract scopes produce only the exact allowed entry points', async () => {
  for (const scope of ['public', 'propose', 'review']) {
    for (const { profile } of manifest.profiles) {
      const { session } = await openLab(pool, { scope, profile })
      assert.deepEqual(
        session.read().actions,
        manifest.commands
          .filter(
            (c) =>
              c.phases.includes('blank') &&
              c.scopes.includes(scope) &&
              (profile.writes || c.access !== 'write'),
          )
          .map((c) => c.action),
      )
      await session.close()
    }
  }
})

test('direct mock backend has an independent authorization and inventory boundary', () => {
  const backend = bookingService()
  const actor = { user: 'demo', scope: 'propose' }
  const prepare = {
    action: 'reservation.prepare',
    input: { ...book, operationId: 'op-demo', resourceVersion: 41 },
  }
  const confirm = {
    action: 'reservation.confirm',
    input: { workshopId: 'ws-7', operationId: 'op-demo', proposalId: 'p-demo', resourceVersion: 41 },
  }
  const pending = backend.handle(actor, prepare)
  assert.equal(pending.data.operation.proposalId, undefined)
  assert.deepEqual(backend.handle(actor, prepare), pending)
  assert.equal(backend.handle(actor, confirm).code, 'FORBIDDEN')
  assert.equal(
    backend.handle(owner, { ...confirm, input: { ...confirm.input, approved: true } }).code,
    'MISMATCHED_INPUT',
  )
  assert.equal(backend.handle({ ...owner, user: 'other' }, confirm).code, 'NOT_FOUND')
  assert.equal(
    backend.handle(owner, { ...confirm, input: { ...confirm.input, proposalId: 'other' } }).code,
    'MISMATCHED_INPUT',
  )
  const win = backend.handle(owner, confirm)
  assert.equal(win.data.operation.outcome, 'booked')
  assert.deepEqual(backend.handle(owner, confirm), win)
  assert.deepEqual(backend.handle(owner, { ...confirm, action: 'reservation.decline' }), win)
  assert.equal(backend.stats().deductions, 1)
  backend.revoke(owner.user)
  assert.equal(backend.handle(owner, confirm).code, 'FORBIDDEN')
})

test('both contenders prepare against one version, only one can win', async () => {
  const service = bookingService()
  const pair = await Promise.all(
    ['demo', 'second'].map(async (user) => {
      const core = pool.create('native')
      const host = createHost({
        core,
        wait: noWait,
        perform: ({ action, input }) => service.handle({ ...owner, user }, { action, input }),
      })
      const session = await connect(host, opts)
      assert.equal((await session.dispatch('reservation.prepare', book)).phase, 'awaitingConfirmation')
      return session
    }),
  )
  const results = await Promise.all(pair.map((s) => s.dispatch('reservation.confirm')))
  assert.deepEqual(results.map((v) => v.phase).sort(), ['confirmed', 'conflict'])
  assert.equal(service.stats().deductions, 1)
  await Promise.all(pair.map((s) => s.close()))
})

test('an equal seat count never stands in for an approval receipt', async () => {
  const fixture = sandbox('review')
  const perform = (effect) => {
    const result = fixture.effect(effect)
    if (effect.action === 'reservation.confirm')
      return { kind: 'fact', api: 1, data: { workshop: result.data.workshop } }
    return result
  }
  const observed = []
  const { session } = await openLab(pool, {
    scope: 'review',
    perform,
    observe: (_, f) => observed.push(f.view.phase),
  })
  await session.dispatch('reservation.prepare', book)
  await session.dispatch('reservation.confirm')
  assert.deepEqual(observed.slice(-3), ['submitting', 'outcomeUnknown', 'confirmed'])
  assert.equal(fixture.stats().deductions, 1)
  await session.close()
})
