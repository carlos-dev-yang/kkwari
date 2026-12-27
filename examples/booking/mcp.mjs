// One trusted, local kkwari process. Keep it alive across reads and submissions.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'

export async function withSeats(run) {
  const child = spawn('./node_modules/.bin/kkwari', ['mcp', 'seats'], {
    cwd: import.meta.dirname,
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const closed = once(child, 'close')
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  let sequence = 0
  async function rpc(method, params) {
    const id = ++sequence
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    const { done, value } = await lines.next()
    if (done) throw Error('Seat session ended')
    const response = JSON.parse(value)
    if (response.id !== id || response.error) throw Error(response.error?.message ?? 'Unexpected response')
    return response.result
  }
  async function call(name, args) {
    const result = await rpc('tools/call', { name, arguments: args })
    return result.structuredContent
  }
  try {
    await rpc('initialize', {
      protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'seats', version: '1' },
    })
    child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
    return await run({
      get: () => call('view_get', {}),
      send: (view, action, input = {}) => call('view_send', { revision: view.revision, action, input }),
    })
  } finally {
    child.stdin.end()
    const [code] = await closed
    if (code !== 0) throw Error('Seat session failed')
  }
}
