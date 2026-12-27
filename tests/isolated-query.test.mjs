// A per-task Wasm cannot even name other modules. Exercise the same Rust
// entry point in the combined build, where a foreign action is a valid ID.
import assert from 'node:assert/strict'
import test from 'node:test'
import { active, engines, manifest } from '../node/cores.mjs'

const history = 'market.history'
const first = { cursor: 'first' }
const empty = {
  kind: 'fact', api: 1,
  data: { cursor: 'first', rangeId: 'a'.repeat(32), remaining: 0, entries: [] },
}

function bind(t, module, grant) {
  const pool = engines()
  const core = pool.create('wasm')
  t.after(() => {
    core.close()
    pool.close()
  })
  const { frame } = core.exchange({
    type: 'bind', module, grants: [grant], scope: 'review', lang: 'ko',
    profile: active, wireId: manifest.wireId, generation: 'history',
  })
  assert.ok(frame.view.actions.includes(module + '.read'))
  if (module !== 'market') assert.ok(!frame.view.actions.includes(history))
  return { core, stamp: frame.view.stamp }
}

test('only marked reads can plan or settle through the isolated Wasm entry point', (t) => {
  const { core, stamp } = bind(t, 'market', 'customer')
  const marked = manifest.commands.filter((c) => c.module === 'market' && c.query)
  assert.deepEqual(marked.map((c) => [c.action, c.query]), [[history, 'history']])
  assert.equal(core.planRead(history), null)
  for (const { action, query } of manifest.commands) {
    if (query) continue
    assert.throws(() => core.query(action, {}), { code: 'NOT_ALLOWED' }, action)
    assert.throws(() => core.query(action, {}, empty), { code: 'NOT_ALLOWED' }, action)
  }
  assert.equal(core.query(history, first).action, history)
  assert.deepEqual(core.query(history, first, empty), { remaining: 0, entries: [] })
  // The original stamp can still start the real task. No private ticket was consumed.
  const { frame } = core.exchange({ type: 'dispatch', stamp, action: 'market.read', input: {} })
  assert.equal(frame.effect.ticket, stamp.revision + 1)
  assert.deepEqual(frame.view.actions, [])
})

test('a valid social binding cannot read a market page, even with a valid reply', (t) => {
  const { core, stamp } = bind(t, 'social', 'member')
  assert.throws(() => core.query(history, first), { code: 'NOT_ALLOWED' })
  assert.throws(() => core.query(history, first, empty), { code: 'NOT_ALLOWED' })
  const { frame } = core.exchange({ type: 'dispatch', stamp, action: 'social.read', input: {} })
  assert.equal(frame.effect.action, 'social.read')
  assert.throws(() => core.query(history, first, empty), { code: 'NOT_ALLOWED' })
})
