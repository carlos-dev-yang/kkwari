// Execute an offer from a local MCP server, then try the same stale offer.
// The server implements a small, sequential tools-only stdio profile.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../../kkwari', import.meta.url))
const server = spawn(process.execPath, [cli, 'view', 'edition', '--lang', 'en', '--mcp'], {
  cwd: new URL('../../', import.meta.url),
  stdio: ['pipe', 'pipe', 'inherit'],
  timeout: 180_000,
})
const closed = once(server, 'close')
const replies = createInterface({ input: server.stdout })[Symbol.asyncIterator]()
let id = 0
const send = (message) => server.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
async function request(method, params) {
  send({ id: ++id, method, params })
  const line = await replies.next()
  assert(!line.done, 'Server stopped before replying to ' + method)
  const message = JSON.parse(line.value)
  assert.equal(message.id, id)
  assert.equal(message.error, undefined)
  return message.result
}
const call = (name, args = {}) => request('tools/call', { name, arguments: args })

try {
  const protocolVersion = '2025-11-25'
  const init = await request('initialize', {
    protocolVersion,
    capabilities: {},
    clientInfo: { name: 'quote-example', version: '1' },
  })
  assert.equal(init.protocolVersion, protocolVersion)
  send({ method: 'notifications/initialized' })

  const { structuredContent: view } = await call('view_get')
  const offer = view.actions.find((item) => item.action === 'edition.quote')
  assert(offer, 'The current view must offer a quote')
  const command = { revision: view.revision, action: offer.action, input: { copies: 101, inks: 2 } }
  const result = await call('view_send', command)
  assert.equal(result.isError, false)
  const [quote] = result.structuredContent.rows
  assert.deepEqual(quote, { copies: 101, inks: 2, sheets: 61, impressions: 122, totalKrw: 15760 })

  // In an app, read the new view before sending another command.
  const stale = await call('view_send', command)
  assert.equal(stale.isError, true)
  assert.equal(stale.structuredContent.error.code, 'STALE_VIEW')
  const current = await call('view_get')
  assert.deepEqual(current.structuredContent, result.structuredContent)
  console.log('PASS  MCP quote · KRW ' + quote.totalKrw + ' · stale offer refused · quote unchanged')
} finally {
  server.stdin.end()
  const [code, signal] = await closed
  assert.equal(code, 0, 'Local MCP server exited with ' + (signal ?? code))
}
