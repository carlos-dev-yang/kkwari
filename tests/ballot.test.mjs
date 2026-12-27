import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { active, engines } from '../node/cores.mjs'
import { makeCaller, openLab } from '../node/lab.mjs'
import { createService } from '../engine/features/vote/fixture.mjs'

const pool = engines()
after(() => pool.close())
const voter = { user: 'demo', scope: 'review' }
const choice = { pollId: 'open', candidateId: 'blue' }
function choose(service, input = choice) {
  const { requestId, resourceVersion } = service.handle(voter, { action: 'vote.select', input }).data
  return { action: 'vote.submit', input: { ...input, requestId, resourceVersion } }
}

test('one authoritative request cannot change owner, selection or be counted twice', () => {
  const service = createService()
  const request = choose(service)
  const cast = service.handle(voter, request)
  assert.equal(cast.data.used, 1)
  assert.equal(cast.data.applied, true)
  for (let i = 0; i < 10; i++) assert.deepEqual(service.handle(voter, request), cast)
  assert.equal(service.handle({ ...voter, scope: 'propose' }, request).code, 'FORBIDDEN')
  assert.equal(service.handle({ ...voter, user: 'other' }, request).code, 'NOT_FOUND')
  assert.equal(
    service.handle(voter, { ...request, input: { ...request.input, candidateId: 'green' } }).code,
    'MISMATCHED_INPUT',
  )
  const next = choose(service)
  assert.equal(service.handle(voter, next).data.applied, false)
  assert.equal(service.stats().votesWritten, 1)
  service.revoke(voter.user)
  assert.equal(service.handle(voter, request).code, 'FORBIDDEN')
})

for (const target of ['native', 'wasm']) {
  test(target + ' stale replies cannot complete the wrong selection or consume a fresh ticket', async () => {
    const core = pool.create(target)
    const service = createService()
    const send = async (event) => {
      const reply = await core.exchange(event)
      assert.equal(reply.error, undefined)
      return reply.frame
    }
    const dispatch = (frame, action, input) =>
      send({ type: 'dispatch', stamp: frame.view.stamp, action, input })
    const reply = (frame) => ({
      type: 'settle',
      stamp: frame.view.stamp,
      ticket: frame.effect.ticket,
      response: service.handle(voter, frame.effect),
    })
    try {
      const open = await send({ type: 'open', generation: 'test', profile: active, scope: 'review' })
      const read = await dispatch(open, 'vote.select', choice)
      const firstReply = reply(read)
      const selected = await send(firstReply)
      const second = await dispatch(selected, 'vote.select', { ...choice, candidateId: 'green' })
      assert.equal((await core.exchange(firstReply)).error, 'STALE_VIEW')
      assert.equal((await core.exchange({ ...firstReply, stamp: second.view.stamp })).error, 'STALE_REPLY')
      const next = await send(reply(second))
      assert.equal(next.view.ballot.candidateId, 'green')
      const submit = await dispatch(next, 'vote.submit', {})
      const ack = reply(submit)
      const tampered = structuredClone(ack)
      tampered.response.data.requestId = 'foreign'
      const uncertain = await send(tampered)
      assert.equal(uncertain.view.phase, 'voteUnknown')
      assert.equal(uncertain.effect.action, 'vote.status')
      assert.equal((await core.exchange(ack)).error, 'STALE_VIEW')
      const result = await send(reply(uncertain))
      assert.equal(result.view.phase, 'voteRecorded')
      assert.equal(result.view.ballot.used, 1)
      assert.equal(service.stats().votesWritten, 1)
    } finally {
      await core.close()
    }
  })
}

test('independent worlds produce identical permissions, requests and results after losing one receipt', async () => {
  const results = await Promise.all(
    ['native', 'wasm'].flatMap((target) =>
      ['web', 'cli', 'ai'].map(async (channel) => {
        const frames = []
        const { session, fixture } = await openLab(pool, {
          scope: 'review',
          target,
          observe: (_, frame) =>
            frames.push({ phase: frame.view.phase, actions: frame.view.actions, request: frame.effect }),
        })
        try {
          const call = await makeCaller(channel, session, 'review', active)
          const selected = await call({ action: 'vote.select', input: choice })
          fixture.configure({ drop: true })
          const final = await call({ action: 'vote.submit', input: {} })
          return { frames, selected, final, count: fixture.stats().votesWritten }
        } finally {
          await session.close()
        }
      }),
    ),
  )
  for (const r of results) assert.deepEqual(r, results[0])
  assert.equal(results[0].count, 1)
  assert.deepEqual(
    results[0].frames.filter((f) => f.request).map((f) => [f.request.action, f.request.afterMs]),
    [
      ['vote.select', 0],
      ['vote.submit', 0],
      ['vote.status', 180],
    ],
  )
  assert.doesNotMatch(JSON.stringify(results[0].final), /requestId|resourceVersion|demo/)
})
