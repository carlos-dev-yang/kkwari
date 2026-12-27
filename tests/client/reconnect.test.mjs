import test from 'node:test'
import assert from 'node:assert/strict'
import { channel, viewProtocol } from '../../runtime/controller.mjs'
import { synchronize } from '../../runtime/session.mjs'

// Drive the queue explicitly. An exact call log catches unintended refreshes,
// submissions and replays even when the final display happens to be correct.
async function session(t, { prepare = assert.fail, code } = {}) {
  const calls = []
  let online, hint, version = 0, sequence = 1
  const row = () => ({
    protocol: viewProtocol,
    revision: '1.' + ++version,
    columns: [],
    rows: [{ sequence }],
    busy: false,
    actions: [
      { action: 'observe', access: 'read' },
      { action: 'back', access: 'local' },
      { action: 'submit', access: 'write' },
    ],
    ...(code && { code }),
  })
  const source = channel(row(), async ({ action }) => {
    calls.push(action)
    const next = row()
    source.commit(next)
    return next
  })
  const job = await synchronize({ controller: source.controller, close: () => source.end() },
    { open: 'observe', refresh: 'observe' },
    {
      follow(want, _, status) {
        hint = want
        online = status
      },
      prepare,
    },
  )
  t.after(job.close)
  const view = () => job.controller.getSnapshot()
  return {
    calls, hint, online, view,
    controls: () => view().actions.map((a) => a.action),
    send: job.controller.send,
    set: (v) => { sequence = v },
  }
}

test('reconnect at unchanged watermark reissues offers without a GET or reviving a stale button', async (t) => {
  const { online, view, controls, send, calls } = await session(t)
  const [_, back, write] = view().actions
  const initial = view()
  online(false)
  assert.deepEqual(controls(), ['back'])
  assert.deepEqual(view().rows, initial.rows)
  assert.notEqual(view().revision, initial.revision)
  const offline = view().actions[0]
  online(true)
  assert.deepEqual(controls(), ['observe', 'back', 'submit'])
  assert.notEqual(view().revision, initial.revision)
  for (const stale of [write, back, offline]) await assert.rejects(send(stale), { code: 'STALE_VIEW' })
  assert.deepEqual(calls, ['observe'])
  await send(view().actions[2])
  assert.deepEqual(calls, ['observe', 'submit'])
})

test('a recovery read shown during disconnection must be executable, no automatic write', async (t) => {
  const { online, view, controls, send, calls } = await session(t, { code: 'TRANSPORT' })
  online(false)
  assert.deepEqual(controls(), ['observe', 'back'])
  await send(view().actions[0])
  assert.deepEqual(calls, ['observe', 'observe'])
})

test('a response prepared before a disconnect is discarded even if the new target is identical', async (t) => {
  const first = Promise.withResolvers()
  const second = Promise.withResolvers()
  const fresh = Promise.withResolvers()
  let count = 0
  const { hint, online, view, calls, send, set, controls } = await session(t, {
    prepare() {
      count++
      if (count === 1) return first.promise
      assert.equal(count, 2)
      second.resolve()
      return fresh.promise
    },
  })
  hint(2)
  await Promise.resolve()
  assert.equal(count, 1)
  online(false)
  assert.deepEqual(controls(), ['back'])
  await send(view().actions[0])
  assert.deepEqual(calls, ['observe', 'back'])
  hint(2)
  online(true)
  const applied = []
  first.resolve(async (consume) => {
    applied.push('old')
    return consume()
  })
  await second.promise
  assert.deepEqual(controls(), ['back'])
  const received = Promise.withResolvers()
  fresh.resolve(async (consume) => {
    applied.push('current')
    set(2)
    const result = await consume()
    received.resolve()
    return result
  })
  await received.promise
  await new Promise(setImmediate)
  assert.deepEqual(calls, ['observe', 'back', 'observe'])
  assert.deepEqual(applied, ['current'])
  assert.equal(view().rows[0].sequence, 2)
  assert.deepEqual(controls(), ['observe', 'back', 'submit'])
})
