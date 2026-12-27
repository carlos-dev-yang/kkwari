// Exercise the commands and client configuration from the site against a real installation.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { join } from 'node:path'

async function session(file, args, options, expectedExit, exercise) {
  const child = spawn(file, args, { ...options, timeout: 120_000 })
  const closed = once(child, 'close')
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  let stderr = ''
  child.stderr.on('data', chunk => { stderr += chunk })
  const send = value => child.stdin.write(JSON.stringify(value) + '\n')
  const read = async () => {
    const { value, done } = await lines.next()
    assert(!done, stderr || 'CLI stopped before replying')
    return JSON.parse(value)
  }
  try {
    await exercise(send, read)
  } finally {
    child.stdin.end()
    await closed
  }
  assert.equal(child.exitCode, expectedExit, stderr)
  assert.equal((await lines.next()).done, true)
}

function check(view, count) {
  assert.equal(typeof view.revision, 'string')
  assert(view.revision)
  assert.deepEqual(view.rows, count === undefined ? [] : [{ meterCount: count }])
  assert.deepEqual(view.actions.map(a => a.action), count === undefined ? ['meter.add'] : ['meter.add', 'meter.clear'])
}

export async function localTools(code, options) {
  const [file, ...args] = code.run.split(' ')
  assert.equal(code.run, './node_modules/.bin/kkwari run meter')
  const input = JSON.parse(code.input)
  assert.deepEqual(input, { revision: 'REVISION', action: 'meter.add', input: { amount: 3 } })
  let revision
  await session(file, args, options, 1, async (send, read) => {
    const first = await read()
    check(first)
    revision = first.revision
    send({ ...input, revision })
    const added = await read()
    check(added, 3)
    send({ ...input, revision })
    assert.equal((await read()).error.code, 'STALE_VIEW')
    send({})
    assert.deepEqual(await read(), added)
    send({ ...input, revision: added.revision, input: { amount: 9997 } })
    const limit = await read()
    check(limit, 10000)
    send({ ...input, revision: limit.revision, input: { amount: 1 } })
    assert.equal((await read()).error.code, 'INVALID_INPUT')
    send({})
    assert.deepEqual(await read(), limit)
  })
  const template = JSON.parse(code.mcp)
  const config = {
    cwd: template.cwd.replace('/path/to/app', () => options.cwd),
    command: template.command.replace('/path/to/app', () => options.cwd),
    args: template.args,
  }
  assert.equal(config.cwd, options.cwd)
  assert.equal(config.command, join(options.cwd, 'node_modules/.bin/kkwari'))
  assert.deepEqual(config.args, ['mcp', 'meter'])
  await session(config.command, config.args, options, 0, async (send, read) => {
    let id = 0
    async function rpc(method, params) {
      send({ jsonrpc: '2.0', id: ++id, method, params })
      const response = await read()
      assert.equal(response.id, id)
      assert(!response.error)
      return response.result
    }
    const protocolVersion = '2025-11-25'
    const init = await rpc('initialize', { protocolVersion, capabilities: {}, clientInfo: { name: 'site', version: '1' } })
    assert.equal(init.protocolVersion, protocolVersion)
    send({ jsonrpc: '2.0', method: 'notifications/initialized' })
    assert.deepEqual((await rpc('tools/list')).tools.map(t => t.name), ['view_get', 'view_send'])
    const call = async (name, args, failed = false) => {
      const result = await rpc('tools/call', { name, arguments: args })
      assert.equal(result.isError, failed)
      return result.structuredContent
    }
    const first = await call('view_get', {})
    check(first)
    assert.notEqual(first.revision, revision)
    const one = await call('view_send', { ...input, revision: first.revision, input: { amount: 1 } })
    check(one, 1)
    const clear = await call('view_send', { revision: one.revision, action: 'meter.clear', input: {} })
    check(clear, 0)
    check(await call('view_send', { ...input, revision: clear.revision }), 3)
    const stale = await call('view_send', { ...input, revision }, true)
    assert.equal(stale.error.code, 'STALE_VIEW')
    check(await call('view_get', {}), 3)
    const three = await call('view_get', {})
    const limit = await call('view_send', { ...input, revision: three.revision, input: { amount: 9997 } })
    check(limit, 10000)
    const refused = await call('view_send', { ...input, revision: limit.revision, input: { amount: 1 } }, true)
    assert.equal(refused.error.code, 'INVALID_INPUT')
    assert.deepEqual(await call('view_get', {}), limit)
  })
  console.log('run + MCP · fresh sessions, add 3, clear offered, stale submissions refused · both preserve 10000')
}

export function rejectNonLocal(options, workflow, expected) {
  for (const cmd of ['run', 'mcp']) {
    const result = spawnSync('./node_modules/.bin/kkwari', [cmd, workflow],
      { ...options, encoding: 'utf8', timeout: 120_000 })
    assert.equal(result.status, 1, result.stderr)
    assert.equal(result.stdout, '')
    assert.equal(JSON.parse(result.stderr).error.code, expected)
  }
  console.log('run + MCP · ' + workflow + ' refused with ' + expected)
}
