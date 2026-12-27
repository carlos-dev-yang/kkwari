// One native owner per stdio process. Only the live Rust projection and
// already advertised actions may leave it, including in diagnostics.
import { MCP_PROTOCOL } from '../../adapters/mcp.mjs'
import { lines } from '../../node/lines.mjs'
import { openController } from '../../runtime/bind.mjs'
import { offerFor } from '../../runtime/controller.mjs'
import { createHost, KkwariError } from '../../runtime/host.mjs'
import { failure } from '../../scripts/features.mjs'
import { permitted, provision } from './host.mjs'

export const headless = (cmd) => cmd === 'run' || cmd === 'mcp'

export function requireLocal(catalog, host, id) {
  if (provision(host, id)) failure('HEADLESS_HOSTED')
  if (catalog.commands.some((c) => c.access !== 'local' || c.requestSchema)) failure('HEADLESS_EXTERNAL')
}

const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const empty = (value) => object(value) && !Object.keys(value).length

// Unknown keys and even duplicate field names can contain user data.
// Report only paths already described by a public input schema.
function rejected(error, controller) {
  const { code, path } = error.diagnostic ?? {}
  if (!code) {
    if (error instanceof KkwariError && error.code !== 'ENGINE_STOPPED') return { error: { code: error.code } }
    throw error
  }
  const known = ['$', '$.action', '$.revision', '$.input'].includes(path) ||
    controller.getSnapshot().actions.some(({ inputSchema }) =>
      Object.keys(inputSchema.properties).some((key) => path === '$.input.' + key))
  return { error: { code, ...(path && { path: known ? path : '$' }) } }
}

function client(controller, decode) {
  return async (get, message, raw = JSON.stringify(message)) => {
    try {
      if (get) {
        await decode('view.open', raw)
        return controller.getSnapshot()
      }
      // Resolve the visible offer before looking up any action-specific
      // schema. The form adapter's string conversions are not JSON inputs.
      if (!object(message)) failure('INVALID_TYPE', { path: '$' })
      if (Object.hasOwn(message, 'form')) failure('UNKNOWN_FIELD', { path: '$' })
      // Let Rust diagnose a missing or malformed envelope. Only a pair
      // of strings can resolve to an offer or reach its specific schema.
      const offer = typeof message.revision === 'string' && typeof message.action === 'string'
        ? offerFor(controller, message) : undefined
      const { input } = await decode('view.send', raw)
      return await controller.send(offer, input)
    } catch (error) {
      return rejected(error, controller)
    }
  }
}

const schema = (properties) => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
})
// The inventory is stable. Command names and their inputs are discovered
// on the current view, never through a tool generated from private output.
const tools = [
  {
    name: 'view_get',
    description: 'Read the current public rows, available actions, input schemas and revision.',
    inputSchema: schema({}),
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'view_send',
    description: 'Change local state using one action and its revision from the latest view. Read again if stale.',
    inputSchema: schema({ revision: { type: 'string' }, action: { type: 'string' }, input: { type: 'object' } }),
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  },
]
const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } })
const only = (value, keys) => object(value) && Object.keys(value).every((key) => keys.includes(key))
const paramsFor = (params, keys) => only(params, [...keys, '_meta']) &&
  (params._meta === undefined || object(params._meta))

// MCP IDs are unique within one connection. Count a sequence from 1 in
// constant space. Bound both the number and size of other IDs without
// evicting a prior ID that a client could then reuse for a new action.
function requestHistory() {
  let next = 1, length = 0
  const other = new Set()
  return (id) => {
    if (other.has(id) || (Number.isSafeInteger(id) && id >= 1 && id < next))
      return rpcError(id, -32600, 'Duplicate request ID')
    if (id === next) {
      do { next++ } while (other.delete(next))
    } else {
      const size = typeof id === 'string' ? id.length : 0
      if (other.size >= 65536 || length + size > 1048576)
        return rpcError(id, -32003, 'Request ID history full. Start a new session.')
      other.add(id)
      length += size
    }
  }
}

function toolResult(id, value) {
  return {
    jsonrpc: '2.0',
    id,
    result: {
      structuredContent: value,
      content: [{ type: 'text', text: JSON.stringify(value) }],
      isError: !!(value.error || value.code),
    },
  }
}

function readMessage(line, decode) {
  if (line === null) failure('LIMIT', { path: '$' })
  // The original bytes go to Rust before reserializing MCP arguments.
  return decode('json', line)
}

function rpc(version, invoke, controller, decode) {
  const remember = requestHistory()
  let state = 'new'
  let since = performance.now(), calls = 0
  return async (line) => {
    let msg
    try {
      msg = await readMessage(line, decode)
    } catch (error) {
      if (!error.diagnostic) throw error
      const { code, path } = error.diagnostic
      if (state === 'open' && (path === '$.params' || path.startsWith('$.params.'))) {
        // Preserve correlation on rejected numbers and duplicate keys.
        // This branch can only return an error. It never dispatches.
        try {
          const id = await decode('mcp.rejected_id', line)
          const invalid = remember(id)
          if (invalid) return invalid
          const prefix = '$.params.arguments'
          if (!path.startsWith(prefix + '.')) return rpcError(id, -32602, 'Invalid params')
          const diagnostic = { code, path: '$' + path.slice(prefix.length) }
          return toolResult(id, rejected({ diagnostic }, controller))
        } catch (badId) {
          if (!badId.diagnostic) throw badId
        }
      }
      return rpcError(undefined, -32700, 'Parse error')
    }
    const { id, method, params = {} } = msg ?? {}
    if (msg?.jsonrpc !== '2.0' || typeof method !== 'string' ||
        (id !== undefined && typeof id !== 'string' && !Number.isSafeInteger(id)))
      return rpcError(undefined, -32600, 'Invalid Request')
    const valid = only(msg, ['jsonrpc', 'method', 'params', 'id'])
    if (id === undefined) {
      if (valid && method === 'notifications/initialized' && state === 'initializing' && paramsFor(params, []))
        state = 'open'
      return
    }
    const duplicate = remember(id)
    if (duplicate) return duplicate
    const reply = (result) => ({ jsonrpc: '2.0', id, result })
    const invalid = () => rpcError(id, -32602, 'Invalid params')
    if (!valid) return rpcError(id, -32600, 'Invalid Request')
    if (method === 'ping') return paramsFor(params, []) ? reply({}) : invalid()
    if (method === 'initialize') {
      if (state !== 'new') return rpcError(id, -32600, 'Already initialized')
      if (!paramsFor(params, ['protocolVersion', 'clientInfo', 'capabilities']) ||
          typeof params.protocolVersion !== 'string' || !object(params.capabilities) ||
          typeof params.clientInfo?.name !== 'string' || typeof params.clientInfo?.version !== 'string')
        return invalid()
      state = 'initializing'
      return reply({
        protocolVersion: MCP_PROTOCOL,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'kkwari', version },
      })
    }
    if (state !== 'open') return rpcError(id, -32002, 'Not initialized')
    if (method === 'tools/list') return paramsFor(params, []) ? reply({ tools }) : invalid()
    if (method !== 'tools/call') return rpcError(id, -32601, 'Method not found')
    if (!paramsFor(params, ['name', 'arguments']) || !tools.some(({ name }) => name === params.name) ||
        (params.arguments !== undefined && !object(params.arguments))) return invalid()
    const now = performance.now()
    if (now - since >= 1000) {
      since = now
      calls = 0
    }
    const value = ++calls > 256
      ? { error: { code: 'RATE_LIMITED' } }
      : await invoke(params.name === 'view_get', params.arguments ?? {})
    return toolResult(id, value)
  }
}

async function stream(mode, version, controller, decode) {
  const write = (value) => new Promise((resolve, reject) => {
    process.stdout.write(JSON.stringify(value) + '\n', (error) => error ? reject(error) : resolve())
  })
  const invoke = client(controller, decode)
  const request = mode === 'mcp' ? rpc(version, invoke, controller, decode) : undefined
  if (!request) await write(controller.getSnapshot())
  for await (const line of lines(process.stdin)) {
    if (request) {
      const response = await request(line)
      if (response) await write(response)
    } else {
      let message
      try {
        message = await readMessage(line, decode)
      } catch (error) {
        process.exitCode = 1
        await write(rejected(error, controller))
        continue
      }
      const result = await invoke(empty(message), message, line)
      if (result.error || result.code) process.exitCode = 1
      await write(result)
    }
  }
}

export async function serve(mode, version, prepare) {
  let pool, owner, stopped
  // Normal disconnects, including a closed output pipe, must still run the
  // project lock's finally and the compiler's pinned-executable cleanup.
  function stop(code) {
    stopped ??= code
    process.exitCode = stopped
    process.stdin.destroy()
  }
  process.on('SIGINT', () => stop(130))
  process.on('SIGTERM', () => stop(143))
  process.on('SIGHUP', () => stop(129))
  process.stdout.on('error', () => stop(1))
  try {
    await prepare()
    if (stopped) return
    const { active, manifest: catalog, nativePool } = await import('../../node/cores.mjs')
    pool = nativePool()
    const core = pool.create()
    // No fixture, endpoint or credentials. Even an unexpected effect
    // cannot reach I/O or receive a simulated successful response.
    const host = createHost({
      core,
      strictEffects: true,
      perform() { throw new KkwariError('HEADLESS_EXTERNAL') },
    })
    const commands = catalog.commands.filter((command) => permitted(command))
    owner = await openController(host, { wireId: catalog.wireId, commands }, {
      module: Object.keys(catalog.modules)[0], scope: 'public', grants: [], profile: active, lang: 'en',
    })
    if (!stopped) await stream(mode, version, owner.controller, core.decode)
  } catch (error) {
    if (stopped) return
    // Verifier reports, compiler messages and private case data are local
    // authoring diagnostics. They never belong in the client's stream.
    const code = error.diagnostic?.code ?? (error instanceof KkwariError ? error.code :
      error.code?.startsWith('ERR_PARSE_ARGS') ? 'INVALID_ARGUMENT' : 'HEADLESS_FAILED')
    console.error(JSON.stringify({ error: { code } }))
    process.exitCode = 1
  } finally {
    await owner?.close().catch(() => {})
    pool?.close()
  }
}
