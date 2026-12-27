// Independent of the feature's handler and of its expected JSON fixtures.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createService } from '../engine/features/vote/fixture.mjs'
import { engines, active } from '../node/cores.mjs'
import { checked } from '../node/guard.mjs'
import { openLab, makeCaller } from '../node/lab.mjs'

const pool = engines()
after(() => pool.close())
const actor = { scope: 'review', user: 'demo' }
const choose = (candidateId = 'blue', pollId = 'club') => ({
  action: 'vote.select',
  input: { candidateId, pollId },
})
const request = (r) => ({
  action: 'vote.submit',
  input: {
    pollId: r.pollId,
    candidateId: r.candidateId,
    resourceVersion: r.resourceVersion,
    requestId: r.requestId,
  },
})

test('only a member in the eligible poll can exercise three separate grants', () => {
  for (const member of [false, true])
    for (const pollId of ['open', 'club']) {
      const count = member && pollId === 'club' ? 3 : 1
      const service = createService({ member })
      const apply = (cmd) => service.handle(actor, cmd)
      const first = apply(choose('blue', pollId)).data
      const concurrent = apply(choose('green', pollId)).data
      const r1 = apply(request(first))
      for (let i = 0; i < 8; i++) assert.deepEqual(apply(request(first)), r1)
      const colliding = apply(request(concurrent))
      if (count === 3) assert.equal(colliding.code, 'STALE_RESOURCE')
      else assert.equal(colliding.data.applied, false)
      for (let k = 1; k <= count; k++) {
        const draft = apply(choose('sand', pollId)).data
        const outcome = apply(request(draft))
        assert.equal(outcome.data.applied, k < count)
        assert.equal(outcome.data.used, Math.min(k + 1, count))
        assert.deepEqual(apply(request(draft)), outcome)
      }
      assert.equal(service.stats().votesWritten, count)
      assert.deepEqual(apply(request(first)), r1)
      service.revoke(actor.user)
      assert.equal(apply(request(first)).code, 'FORBIDDEN')
    }
})

test('eligibility cannot enter a command or an untyped fixture', () => {
  for (const member of ['true', false, null, 1]) {
    const c = choose()
    c.input.member = member
    assert.throws(() => checked('command', c), { code: 'UNKNOWN_FIELD' })
    if (member !== false) assert.throws(() => checked('initial', { member }), { code: 'INVALID_TYPE' })
  }
})

for (const target of ['native', 'wasm']) {
  test(target + ' reordered receipts and foreign responses cannot consume the next choice', async () => {
    let previous
    const world = createService({ member: true })
    const phases = []
    const actions = []
    let duplicate = true
    const { session } = await openLab(pool, {
      target,
      scope: 'review',
      observe: (_, f) => {
        phases.push(f.view.phase)
        if (f.effect) actions.push(f.effect.action)
      },
      perform: (effect) => {
        const response = world.handle(actor, effect)
        if (effect.action !== 'vote.submit') return response
        if (!previous) {
          previous = response
          return response
        }
        if (duplicate) {
          duplicate = false
          return previous
        }
        return response
      },
    })
    try {
      const call = await makeCaller('ai', session, 'review', active)
      await call(choose())
      const first = await call({ action: 'vote.submit', input: {} })
      assert.deepEqual(first.actions, ['vote.select', 'vote.status'])
      assert.equal(first.ballot.remaining, 2)
      await assert.rejects(call({ action: 'vote.submit', input: {} }), { code: 'NOT_ALLOWED' })
      await assert.rejects(call(choose('green', 'open')), { code: 'INVALID_INPUT' })
      await call(choose('green'))
      const second = await call({ action: 'vote.submit', input: {} })
      assert.deepEqual(phases.slice(-3), ['voteSending', 'voteUnknown', 'voteRecorded'])
      assert.deepEqual(actions, ['vote.select', 'vote.submit', 'vote.select', 'vote.submit', 'vote.status'])
      assert.equal(second.ballot.candidateId, 'green')
      assert.equal(second.ballot.remaining, 1)
      assert.equal(world.stats().votesWritten, 2)
      await call(choose('sand'))
      world.revoke(actor.user)
      const gone = await call({ action: 'vote.submit', input: {} })
      assert.deepEqual(gone, { phase: 'voteRevoked', actions: [], code: 'FORBIDDEN' })
      assert.equal(world.stats().votesWritten, 2)
    } finally {
      await session.close()
    }
  })
}
