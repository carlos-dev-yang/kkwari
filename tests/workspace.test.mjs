import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { active, root, engines, manifest } from '../node/cores.mjs'
import { openLab, sandbox } from '../node/lab.mjs'
import { workspace } from '../runtime/workspace.mjs'
import { mcpSession, MCP_PROTOCOL } from '../adapters/mcp.mjs'

const pool = engines()
after(() => pool.close())
const read = { action: 'workshop.read', input: { workshopId: 'ws-7' } }
const quote = { action: 'edition.quote', input: { copies: 101, inks: 2 } }

for (const target of ['native', 'wasm']) {
  test(target + ' independent modules make progress while the other API is blocked', async () => {
    const release = Promise.withResolvers()
    const waiting = Promise.withResolvers()
    const world = sandbox('review')
    const app = workspace(manifest, async (module) => {
      const perform = async (effect) => {
        assert.equal(module, 'booking')
        waiting.resolve()
        await release.promise
        return world.effect(effect)
      }
      return (await openLab(pool, { target, scope: 'review', perform })).session
    })
    const [a, b, second] = await Promise.all([
      app.open('booking'),
      app.open('edition'),
      app.open('edition', 'other'),
    ])
    const initial = b.read()
    assert.deepEqual(initial.actions, ['edition.quote'])
    assert.deepEqual(a.read().actions, ['workshop.read', 'reservation.prepare', 'reservation.status'])
    assert.ok(Object.isFrozen(initial) && Object.isFrozen(initial.actions))
    const seen = []
    const stop = b.watch((snapshot) => seen.push(snapshot))
    assert.strictEqual(seen[0], initial)
    await assert.rejects(b.dispatch(quote.action, quote.input, second.read()), { code: 'STALE_VIEW' })
    await assert.rejects(b.dispatch(quote.action, quote.input, structuredClone(initial)), {
      code: 'STALE_VIEW',
    })
    assert.strictEqual(b.read(), initial)
    const aStates = [],
      bStates = []
    a.watch(
      (p) => aStates.push(p),
      (v) => v.phase,
    )
    b.watch(
      (p) => bStates.push(p),
      (v) => v.phase,
    )
    const task = a.dispatch(read.action, read.input)
    await waiting.promise
    try {
      assert.deepEqual(aStates, ['blank', 'loading'])
      const result = await b.dispatch(quote.action, quote.input, initial)
      assert.strictEqual(seen[1], result)
      assert.strictEqual(b.read(), result)
      assert.equal(result.quote.totalKrw, 15760)
      assert.deepEqual(result.actions, ['edition.quote'])
      await assert.rejects(b.dispatch(quote.action, quote.input, initial), { code: 'STALE_VIEW' })
      stop()
      assert.equal(second.read().phase, 'blank')
      assert.equal((await second.dispatch(quote.action, { copies: 1, inks: 1 })).quote.totalKrw, 3720)
      assert.equal(a.read().phase, 'loading')
      const stale = b.read()
      await b.close()
      assert.throws(() => b.read(), { code: 'CLOSED' })
      assert.equal(second.read().quote.totalKrw, 3720)
      const fresh = await app.open('edition')
      assert.equal(fresh.read().phase, 'blank')
      await assert.rejects(fresh.dispatch(quote.action, quote.input, stale), { code: 'STALE_VIEW' })
      await assert.rejects(fresh.dispatch(read.action, read.input), { code: 'WRONG_MODULE' })
      await b.close() // stale handle cannot close the replacement
      assert.equal(fresh.read().phase, 'blank')
      release.resolve()
      assert.equal((await task).phase, 'ready')
      assert.deepEqual(aStates, ['blank', 'loading', 'ready'])
      assert.deepEqual(bStates, ['blank', 'quoted'])
    } finally {
      release.resolve()
      await app.close()
    }
    await assert.rejects(app.open('edition'), { code: 'CLOSED' })
  })
}

test('batch and MCP can interleave modules without resetting their workflow', async () => {
  const cmds = [
    read,
    quote,
    { action: 'reservation.prepare', input: { ...read.input, quantity: 1 } },
    { action: 'edition.quote', input: { copies: 2, inks: 1 } },
    { action: 'edition.undo' },
  ]
  const batch = execFileSync(root + 'kkwari', ['batch'], {
    input: cmds.map((c) => JSON.stringify(c)).join('\n'),
    encoding: 'utf8',
  })
    .trim()
    .split('\n')
    .map((x) => JSON.parse(x))
  assert.deepEqual(
    batch.map((v) => v.phase),
    ['ready', 'quoted', 'awaitingConfirmation', 'quoted', 'quoted'],
  )
  assert.equal(batch.at(-1).quote.totalKrw, 15760)
  const app = workspace(manifest, async () => (await openLab(pool)).session)
  try {
    const rpc = mcpSession(app, manifest, 'propose', active)
    let id = 0
    const req = (method, params) => rpc({ jsonrpc: '2.0', id: ++id, method, params })
    await req('initialize', { protocolVersion: MCP_PROTOCOL, clientInfo: { name: 'lab', version: '1' } })
    await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' })
    for (const [i, c] of cmds.entries()) {
      const r = await req('tools/call', { name: c.action.replace('.', '_'), arguments: c.input })
      assert.deepEqual(r.result.structuredContent, batch[i])
    }
  } finally {
    await app.close()
  }
})
