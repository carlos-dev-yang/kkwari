import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { active, engines } from '../node/cores.mjs'
import { checked, validate } from '../node/guard.mjs'
import { openLab } from '../node/lab.mjs'
import { httpEffects } from '../runtime/host.mjs'
import { bookingService, owner } from '../backend/booking.mjs'

const pool = engines()
after(() => pool.close())
const input = { workshopId: 'ws-7' }
const action = 'edition.quote'
const form = (copies) => [
  ['copies', copies],
  ['inks', '2'],
]
const valid = JSON.stringify(bookingService().handle(owner, { action: 'workshop.read', input }))

for (const target of ['native', 'wasm']) {
  test(target + ' event shapes are exact and malformed close cannot destroy a live session', async () => {
    const core = pool.create(target)
    const hello = { type: 'open', generation: 'one', scope: 'public', profile: active }
    const expectRejected = async (message) =>
      assert.deepEqual(await core.exchange(message), { error: 'INVALID_INPUT' })
    try {
      await expectRejected({ ...hello, profile: [1, 1, 1, 1, true] })
      for (const key of ['protocol', 'schema', 'api', 'state']) {
        for (const value of [65536, -1, '1', null, undefined])
          await expectRejected({ ...hello, profile: { ...active, [key]: value } })
      }
      await expectRejected({ ...hello, profile: { ...active, writes: 1 } })
      await expectRejected({ ...hello, profile: { ...active, extra: true } })
      await expectRejected({ ...hello, scope: { public: null } })
      await expectRejected({ ...hello, wireId: null })
      const { frame } = await core.exchange(hello)
      const { stamp } = frame.view
      const cmd = { type: 'dispatch', action, input: { copies: 2, inks: 1 }, stamp }
      await expectRejected({ ...cmd, stamp: [stamp.contract, stamp.generation, stamp.revision] })
      for (const revision of [4294967296, -1, '1', null, undefined])
        await expectRejected({ ...cmd, stamp: { ...stamp, revision } })
      await expectRejected({ ...cmd, stamp: { ...stamp, generation: 1 } })
      await expectRejected({ ...cmd, stamp: { ...stamp, contract: null } })
      await expectRejected({ ...cmd, stamp: { ...stamp, extra: true } })
      await expectRejected({ ...cmd, action: { 'edition.quote': null } })
      await expectRejected({ type: 'close', reason: 'typo' })
      assert.equal((await core.exchange(cmd)).frame.view.phase, 'quoted')
    } finally {
      await core.close()
    }
  })

  test(
    target + ' positional records, externally tagged enums and extra keys cannot become receipts',
    async () => {
      const row = {
        applied: false,
        candidateId: 'blue',
        limit: 1,
        pollId: 'open',
        requestId: 'r-1',
        resourceVersion: 1,
        used: 0,
      }
      const fact = { kind: 'fact', api: 1, data: row }
      const choose = { pollId: 'open', candidateId: 'blue' }
      let reply
      const { session } = await openLab(pool, { target, perform: () => reply })
      try {
        for (reply of [
          { ...fact, data: Object.values(row) },
          { ...fact, data: { ...row, extra: null } },
          { ...fact, data: { ...row, resourceVersion: 4294967297 } },
          { ...fact, extra: false },
          { kind: 'failure', code: { FORBIDDEN: null } },
          { kind: 'failure', code: 'FORBIDDEN', api: 1 },
        ]) {
          const bad = await session.dispatch('vote.select', choose)
          assert.equal(bad.code, 'INVALID_RESPONSE')
          assert.equal(bad.phase, 'voteUnavailable')
          assert.equal(bad.ballot, undefined)
        }
        reply = fact
        assert.equal((await session.dispatch('vote.select', choose)).phase, 'voteSelected')
      } finally {
        await session.close()
      }
    },
  )

  test(target + ' nested service objects and optional fields preserve type and absence', async () => {
    const fact = JSON.parse(valid)
    const w = fact.data.workshop
    let reply
    const { session } = await openLab(pool, { target, scope: 'review', perform: () => reply })
    try {
      for (const data of [
        {
          ...fact.data,
          workshop: [
            w.endsAt,
            w.remainingSeats,
            w.resourceVersion,
            w.startsAt,
            w.title,
            w.venue,
            w.workshopId,
          ],
        },
        { ...fact.data, operation: null },
        { ...fact.data, draftId: null },
        { ...fact.data, workshop: { ...w, remainingSeats: 1000001 } },
        { ...fact.data, workshop: { ...w, extra: 0 } },
      ]) {
        reply = { ...fact, data }
        const state = await session.dispatch('workshop.read', input)
        assert.equal(state.code, 'INVALID_RESPONSE')
        assert.equal(state.workshop, undefined)
      }
      reply = fact
      assert.equal((await session.dispatch('workshop.read', input)).phase, 'ready')
    } finally {
      await session.close()
    }
  })

  test(
    target + ' oversized or unencodable write replies cannot strand a ticket or repeat a vote',
    async () => {
      const draft = {
        applied: false,
        candidateId: 'blue',
        limit: 1,
        pollId: 'open',
        requestId: 'r-1',
        resourceVersion: 1,
        used: 0,
      }
      const bytes = new TextEncoder()
      const long = 'a'.repeat(140000)
      const invalid = [
        () => ({ kind: 'fact', api: 1, data: long }),
        () => bytes.encode(JSON.stringify({ kind: 'fact', api: 1, data: long })),
        () => ({ kind: 'fact', api: 1, data: '\ud800' }),
        () => ({ kind: 'fact', api: 1, data: Array.from({ length: 33 }).reduce((v) => [v], null) }),
        () => {
          throw Error('connection reset after send')
        },
      ]
      for (const bad of invalid) {
        const calls = []
        const { session } = await openLab(pool, {
          target,
          scope: 'review',
          perform(e) {
            calls.push(e.action)
            e.ticket = -1
            if (e.action === 'vote.select') return { kind: 'fact', api: 1, data: draft }
            if (e.action === 'vote.submit') return bad()
            return { kind: 'fact', api: 1, data: { ...draft, resourceVersion: 2, applied: true, used: 1 } }
          },
        })
        try {
          await session.dispatch('vote.select', { pollId: 'open', candidateId: 'blue' })
          const result = await session.dispatch('vote.submit')
          assert.equal(result.phase, 'voteRecorded')
          assert.equal(result.ballot.used, 1)
          assert.deepEqual(calls, ['vote.select', 'vote.submit', 'vote.status'])
        } finally {
          await session.close()
        }
      }
    },
  )

  test(target + ' HTTP observations keep original integer spelling and duplicate keys', async (t) => {
    let body = valid
    const server = createServer((_, res) => {
      res.setHeader('content-type', 'application/json')
      res.end(body)
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    t.after(() => new Promise((resolve) => server.close(resolve)))
    const perform = httpEffects('http://127.0.0.1:' + server.address().port, {})
    const { session } = await openLab(pool, { perform, scope: 'review', target })
    try {
      for (const bytes of [
        valid.replace('"remainingSeats":1', '"remainingSeats":1.000000000000000001'),
        valid.replace('"api":1', '"api":99,"api":1'),
        valid.replace('"api":1', '"api":1e0'),
        Buffer.from([0xff, 0xfe]),
        'x'.repeat(140000),
      ]) {
        body = bytes
        const bad = await session.dispatch('workshop.read', input)
        assert.equal(bad.phase, 'unavailable')
        assert.equal(bad.code, 'INVALID_RESPONSE')
        assert.equal(bad.workshop, undefined)
      }
      body = valid
      const view = await session.dispatch('workshop.read', input)
      assert.equal(view.phase, 'ready')
    } finally {
      await session.close()
    }
  })

  test(target + ' explicit forms are lossless and JSON commands never coerce strings', async () => {
    const events = []
    const { session } = await openLab(pool, {
      scope: 'review',
      target,
      observe: (event) => events.push(event),
    })
    try {
      const before = session.read()
      for (const copies of [
        '',
        '1.000000000000000001',
        '001',
        '+1',
        '1e0',
        '0x11',
        '1 ',
        ' -1',
        '0',
        '9007199254740993',
        null,
        1,
        false,
      ]) {
        await assert.rejects(session.dispatchForm(action, form(copies)), { code: 'INVALID_INPUT' })
        assert.equal(before, session.read())
      }
      await assert.rejects(session.dispatchForm(action, [...form('2'), ['copies', '3']]), {
        code: 'INVALID_INPUT',
      })
      await assert.rejects(session.dispatch(action, { copies: '101', inks: 2 }), { code: 'INVALID_INPUT' })
      const view = await session.dispatchForm(action, form('101'))
      assert.equal(view.quote.totalKrw, 15760)
      assert.equal(events.length, 2)
      assert.deepEqual(events[1], {
        type: 'dispatch',
        stamp: before.stamp,
        action,
        input: { copies: 101, inks: 2 },
      })
    } finally {
      await session.close()
    }
  })

  test(target + ' JS-only values cannot disappear into an apparently valid command', async () => {
    const { session } = await openLab(pool, { target })
    try {
      for (const extra of [
        undefined,
        () => {},
        Symbol(),
        NaN,
        Infinity,
        -0,
        1n,
        new Date(),
        new Map(),
        {
          toJSON() {
            return undefined
          },
        },
      ]) {
        await assert.rejects(session.dispatch(action, { copies: 2, inks: 1, extra }), {
          code: 'INVALID_INPUT',
        })
      }
      assert.equal(session.read().phase, 'blank')
    } finally {
      await session.close()
    }
    assert.throws(() => checked('faults', { drop: undefined }), { code: 'INVALID_INPUT' })
    for (const invalid of ['{"drop":"false"}', '{"compete":1}', '{"drop":null}', '{"x":true}'])
      assert.throws(() => validate('settings', invalid, target))
    assert.deepEqual(validate('settings', '{"drop":false}', target), { drop: false })
  })
}
