import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bindView, connect } from '../runtime/client.mjs'
import { KkwariError } from '../runtime/host.mjs'
const frame = (revision, phase, enabled = true) => ({
  stamp: { generation: 'a', contract: 'example', revision },
  phase,
  actions: enabled ? ['estimate'] : [],
})
for (const mode of ['bound controller', 'workflow session']) {
  async function fixture(sender) {
    const initial = frame(1, 'ready')
    const transport = {
      send(event, publish) {
        if (event.type === 'open' || event.type === 'bind') return publish(initial)
        return sender(event, publish)
      },
      close() {},
    }
    const session = { generation: 'a', scope: 'review', profile: 'demo', wireId: 'example' }
    return mode === 'bound controller'
      ? bindView(transport, { ...session, module: 'meter', grants: [] })
      : connect(transport, session)
  }
  test(
    mode + ' exposes the ready frame only once the return channel can take another submission',
    async () => {
      const gate = Promise.withResolvers()
      const calls = []
      const session = await fixture(async (event, publish) => {
        calls.push(event.stamp.revision)
        const n = event.stamp.revision
        publish(frame(n + 1, 'working', false))
        publish(frame(n + 2, 'ready'))
        if (n === 1) await gate.promise
      })
      const observations = []
      let next
      session.watch((v) => observations.push([v.stamp.revision, v.actions.length]))
      session.watch((v) => {
        if (v.stamp.revision === 3) next = session.dispatchForm('estimate', [], v).catch((e) => e.code)
      })
      const task = session.dispatch('estimate')
      const during = session.read()
      await assert.rejects(session.dispatch('estimate'), { code: 'BUSY' })
      gate.resolve()
      const first = await task
      const second = await next
      assert.deepEqual([during.phase, during.actions.length], ['working', 0])
      assert.equal(first.stamp.revision, 3)
      assert.equal(second.stamp.revision, 5)
      assert.deepEqual(calls, [1, 3])
      assert.deepEqual(observations, [
        [1, 1],
        [2, 0],
        [3, 1],
        [4, 0],
        [5, 1],
      ])
      await session.close()
    },
  )
  test(
    mode + ' drops an actionable value on an incomplete response, including a post-error late event',
    async () => {
      let late
      const session = await fixture(async (_event, publish) => {
        late = publish
        publish(frame(2, 'working', false))
        publish(frame(3, 'ready'))
        throw new KkwariError('TRANSPORT')
      })
      const seen = []
      session.watch((v) => seen.push(v.stamp.revision))
      await assert.rejects(session.dispatch('estimate'), { code: 'TRANSPORT' })
      late(frame(4, 'ready'))
      assert.deepEqual(seen, [1, 2])
      assert.equal(session.read().actions.length, 0)
      await session.close()
    },
  )
  test(mode + ' close wins during an unfinished response', async () => {
    const gate = Promise.withResolvers()
    const session = await fixture(async (_, publish) => {
      publish(frame(2, 'ready'))
      await gate.promise
    })
    const seen = []
    session.watch((v) => seen.push(v.stamp.revision))
    const task = session.dispatch('estimate')
    await session.close()
    gate.resolve()
    await assert.rejects(task, { code: 'CLOSED' })
    assert.deepEqual(seen, [1])
  })
}
