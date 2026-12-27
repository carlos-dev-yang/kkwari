// Exercise the installed protocols without the sample client's approval filter.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'

async function exercise(initial, send, limit) {
  const review = (view, quantity, failed) =>
    send({ revision: view.revision, action: 'seats.review', input: { quantity } }, failed)
  const confirm = (view, failed) => send({ revision: view.revision, action: 'seats.confirm', input: {} }, failed)
  const actions = view => view.actions.map(a => a.action)
  const refusal = {
    requested: limit + 1, capacity: limit, confirmed: false, reason: 'CAPACITY_EXCEEDED', retryable: false,
  }
  assert.deepEqual(initial.rows, [])
  assert.deepEqual(actions(initial), ['seats.review'])
  for (const [quantity, code] of [[JSON.rawJSON('1.0000000000000001'), 'INVALID_TYPE'], [9, 'OUT_OF_RANGE']]) {
    assert.deepEqual(await review(initial, quantity, true), { error: { code, path: '$.input.quantity' } })
    assert.deepEqual(await send(), initial)
  }

  const first = await review(initial, limit + 1, true)
  assert.equal(first.code, 'UNAVAILABLE')
  assert.deepEqual(first.rows, [refusal])
  assert.deepEqual(actions(first), ['seats.review'])
  const accepted = await review(first, limit)
  assert.deepEqual(accepted.rows, [{ seatCount: limit, confirmed: false }])
  assert.deepEqual(actions(accepted), ['seats.review', 'seats.confirm'])

  // A schema error never reaches the handler, so even the offer is unchanged.
  for (const quantity of [0, 9]) {
    assert.deepEqual(await review(accepted, quantity, true), { error: { code: 'OUT_OF_RANGE', path: '$.input.quantity' } })
    assert.deepEqual(await send(), accepted)
  }

  const denied = await review(accepted, limit + 1, true)
  assert.notEqual(denied.revision, accepted.revision)
  assert.equal(denied.code, 'UNAVAILABLE')
  assert.deepEqual(denied.rows, [{ ...refusal, seatCount: limit }])
  assert.deepEqual(actions(denied), ['seats.review'])
  assert.deepEqual(await send(undefined, true), denied)
  assert.deepEqual(await confirm(accepted, true), { error: { code: 'STALE_VIEW' } })
  assert.deepEqual(await confirm(denied, true), { error: { code: 'NOT_ALLOWED' } })
  assert.deepEqual(await send(undefined, true), denied)

  const fresh = await review(denied, limit)
  assert.notEqual(fresh.revision, accepted.revision)
  assert.deepEqual(fresh.rows, accepted.rows)
  assert.deepEqual(actions(fresh), actions(accepted))
  const done = await confirm(fresh)
  assert.deepEqual(done.rows, [{ seatCount: limit, confirmed: true }])
  assert.deepEqual(actions(done), [])
}

export async function checkHeadless(app, limit) {
  for (const mode of ['run', 'mcp']) {
    const child = spawn('./node_modules/.bin/kkwari', [mode, 'seats'], {
      cwd: app, stdio: ['pipe', 'pipe', 'inherit'], timeout: 60000,
    })
    const closed = once(child, 'close')
    const output = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
    const write = value => child.stdin.write(JSON.stringify(value) + '\n')
    async function receive() {
      const line = await output.next()
      assert.ok(!line.done, 'Unexpected EOF from ' + mode)
      return JSON.parse(line.value)
    }
    let id = 0
    async function rpc(method, params) {
      write({ jsonrpc: '2.0', id: ++id, method, params })
      const reply = await receive()
      assert.equal(reply.id, id)
      assert.equal(reply.error, undefined)
      return reply.result
    }
    try {
      if (mode === 'run') {
        await exercise(await receive(), (command = {}) => { write(command); return receive() }, limit)
      } else {
        await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } })
        write({ jsonrpc: '2.0', method: 'notifications/initialized' })
        const call = async (command, failed = false) => {
          const result = await rpc('tools/call', { name: command ? 'view_send' : 'view_get', arguments: command ?? {} })
          assert.equal(result.isError, failed, JSON.stringify(result))
          return result.structuredContent
        }
        await exercise(await call(), call, limit)
      }
    } finally {
      child.stdin.end()
      await closed
    }
    assert.equal(child.exitCode, mode === 'run' ? 1 : 0)
  }
}
