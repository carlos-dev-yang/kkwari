// Two independent native processes. Never copy an action revision between clients.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

export async function checkClient(mode, app, env) {
  const child = spawn(join(app, 'node_modules/.bin/kkwari'), [mode, 'meter'], {
    cwd: app, env, timeout: 180000, stdio: ['pipe', 'pipe', 'inherit'],
  })
  const closed = once(child, 'close')
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const send = message => child.stdin.write(JSON.stringify(message) + '\n')
  async function read() {
    const line = await lines.next()
    assert.ok(!line.done, mode + ' stopped before replying')
    return JSON.parse(line.value)
  }
  let id = 0
  async function rpc(method, params) {
    send({ jsonrpc: '2.0', id: ++id, method, params })
    const reply = await read()
    assert.equal(reply.id, id)
    assert.equal(reply.error, undefined)
    return reply.result
  }
  async function request(action) {
    if (mode === 'run') {
      send(action ?? {})
      return read()
    }
    const { structuredContent } = await rpc('tools/call', {
      name: action ? 'view_send' : 'view_get', arguments: action ?? {},
    })
    return structuredContent
  }
  let verified = false
  try {
    if (mode === 'mcp') {
      await rpc('initialize', {
        protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'capacity', version: '1' },
      })
      send({ jsonrpc: '2.0', method: 'notifications/initialized' })
    }
    let view = mode === 'run' ? await read() : await request()
    assert.deepEqual(view.rows, [])
    const counts = []
    for (const [amount, expected, refusal] of [[9999, 9999], [2, 9999, 'INVALID_INPUT'], [1, 10000]]) {
      const { action } = view.actions.find(item => item.action === 'meter.add')
      const reply = await request({ revision: view.revision, action, input: { amount } })
      assert.equal(reply.error?.code, refusal)
      view = refusal ? await request() : reply
      assert.deepEqual(view.rows, [{ meterCount: expected }])
      assert.deepEqual(view.actions.map(item => item.action), ['meter.add', 'meter.clear'])
      counts.push(view.rows[0].meterCount)
    }
    verified = true
    return counts
  } finally {
    child.stdin.end()
    // JSON lines signals a rejected submission at EOF. MCP uses the tool response.
    const status = await closed
    if (verified) assert.deepEqual(status, [mode === 'run' ? 1 : 0, null])
  }
}
