// One local process per session. Only the transport differs between CLI and MCP.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'

export async function withTool(app, workflow, protocol, run) {
  if (!['mcp', 'run'].includes(protocol)) throw Error('Expected mcp or run')
  const child = spawn('./node_modules/.bin/kkwari', [protocol, workflow], {
    cwd: app, stdio: ['pipe', 'pipe', 'inherit'],
  })
  const closed = once(child, 'close')
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const write = data => child.stdin.write(JSON.stringify(data) + '\n')
  let opening = true
  let sequence = 0
  let status = 0
  async function read() {
    const { done, value } = await lines.next()
    if (done) throw Error('Session ended unexpectedly')
    return JSON.parse(value)
  }
  async function rpc(method, params) {
    const id = ++sequence
    write({ jsonrpc: '2.0', id, method, params })
    const reply = await read()
    if (reply.id !== id || reply.error) throw Error(reply.error?.message ?? 'Unexpected response')
    return reply.result
  }
  async function call(command) {
    if (protocol === 'run') {
      // The first line is the opening view. Each subsequent read sends {}.
      if (opening && command) throw Error('Read the opening view first')
      if (!opening) write(command ?? {})
      opening = false
      const value = await read()
      if (value.error || value.code) status = 1
      return value
    }
    const result = await rpc('tools/call', {
      name: command ? 'view_send' : 'view_get', arguments: command ?? {},
    })
    const value = result.structuredContent
    if (result.isError !== Boolean(value.error || value.code)) throw Error('Inconsistent MCP response')
    return value
  }
  try {
    if (protocol === 'mcp') {
      await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: workflow, version: '1' } })
      write({ jsonrpc: '2.0', method: 'notifications/initialized' })
    }
    return await run({
      get: () => call(),
      send: (view, action, input = {}) => call({ revision: view.revision, action, input }),
    })
  } finally {
    child.stdin.end()
    const [code] = await closed
    if (code !== status) throw Error(workflow + ' ' + protocol + ' exited with ' + code)
  }
}
