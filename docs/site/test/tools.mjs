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
  const actions = count === undefined ? ['meter.add']
    : count === 10000 ? ['meter.clear'] : ['meter.add', 'meter.clear']
  assert.deepEqual(view.actions.map(a => a.action), actions)
}

// The rule can reject an amount even while add is offered. At capacity
// there is no positive amount left to offer. A new reset restores add.
async function limitCheck(three, send, current) {
  const add = (view, amount, failed = false) =>
    send({ revision: view.revision, action: 'meter.add', input: { amount } }, failed)
  const near = await add(three, 9996)
  check(near, 9999)
  assert.equal((await add(near, 2, true)).error.code, 'INVALID_INPUT')
  assert.deepEqual(await current(), near)
  const limit = await add(near, 1)
  check(limit, 10000)
  assert.equal((await add(limit, 1, true)).error.code, 'NOT_ALLOWED')
  assert.deepEqual(await current(), limit)
  check(await send({ revision: limit.revision, action: 'meter.clear', input: {} }), 0)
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
    const submit = command => { send(command); return read() }
    await limitCheck(added, submit, () => submit({}))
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
    const three = await call('view_get', {})
    check(three, 3)
    await limitCheck(three, (command, failed) => call('view_send', command, failed), () => call('view_get', {}))
  })
  console.log('run + MCP · fresh sessions, stale submissions refused · 9999 + 2 refused, 10000 offers only clear')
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
