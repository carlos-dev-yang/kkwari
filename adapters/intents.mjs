// Both machine clients submit exactly the view revision, command and inputs.
// The session is selected before any client packet. No authority in the packet.
import { validate } from '../node/guard.mjs'
import { lines } from '../node/lines.mjs'
import { assertWire, KkwariError } from '../runtime/host.mjs'
import { offerFor } from '../runtime/controller.mjs'
import { MCP_PROTOCOL } from './mcp.mjs'

// Keep the original bytes for both checks. Resolve the visible offer before
// exposing any detail of its schema. The sender must validate it again
// against the live snapshot when the asynchronous codec returns.
export async function resolveIntent(controller, raw, decode = validate) {
  const message = await decode('json', raw)
  const offer = offerFor(controller, message ?? {})
  const { input } = await decode('view.send', raw)
  return { offer, input }
}

export async function submit(controller, raw) {
  const { offer, input } = await resolveIntent(controller, raw)
  return controller.send(offer, input)
}

function failure(error) {
  return {
    code: error.diagnostic?.code ?? (error instanceof KkwariError ? error.code : 'INVALID_INPUT'),
    ...(error.diagnostic?.path ? { path: error.diagnostic.path } : {}),
  }
}

export async function batch(controller, input = process.stdin, output = process.stdout) {
  const put = (value) => output.write(JSON.stringify(value) + '\n')
  put(controller.getSnapshot())
  let ok = true
  for await (const line of lines(input)) {
    try {
      const view = await submit(controller, line)
      if (view.code) ok = false
      put(view)
    } catch (e) {
      ok = false
      put({ error: failure(e) })
    }
  }
  return ok
}

const object = (properties) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
})
const read = {
  name: 'view_get',
  description: '현재 허용된 값과 동작, 입력 형식, revision을 읽습니다.',
  inputSchema: object({}),
  annotations: { readOnlyHint: true },
}
const send = {
  name: 'view_send',
  description:
    '최근 응답의 actions에서 한 동작을 골라 같은 revision과 입력을 보냅니다. 쓰기는 사용자 승인을 먼저 확인하세요.',
  inputSchema: object({
    revision: { type: 'string' },
    action: { type: 'string' },
    input: { type: 'object' },
  }),
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
}

// A stable tool inventory. Only the bound snapshot contains named operations.
// Avoid caching private tool definitions after a task or permission change.
export function controllerRpc(controller) {
  let state = 'new'
  return async (msg) => {
    const { method, id, params = {} } = msg ?? {}
    const reply = (result) => ({ jsonrpc: '2.0', id, result })
    const fail = (code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })
    const tool = (value, error = false) =>
      reply({
        structuredContent: value,
        content: [{ type: 'text', text: JSON.stringify(value) }],
        isError: error,
      })
    if (
      msg?.jsonrpc !== '2.0' ||
      typeof method !== 'string' ||
      (id !== undefined && typeof id !== 'string' && !Number.isSafeInteger(id))
    )
      return fail(-32600, 'Invalid Request')
    if (id === undefined) {
      if (method === 'notifications/initialized' && state === 'initializing') state = 'open'
      return null
    }
    if (method === 'ping') return reply({})
    if (method === 'initialize' && state === 'new') {
      if (typeof params?.clientInfo?.name !== 'string' || typeof params?.protocolVersion !== 'string')
        return fail(-32602, 'Invalid params')
      state = 'initializing'
      return reply({
        protocolVersion: MCP_PROTOCOL,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'kkwari-view', version: '1.0.0' },
      })
    }
    if (state !== 'open') return fail(-32002, 'Not initialized')
    if (method === 'tools/list') return reply({ tools: [read, send] })
    if (method !== 'tools/call') return fail(-32601, 'Method not found')
    if (
      ![read.name, send.name].includes(params?.name) ||
      Object.keys(params).some((k) => !['name', 'arguments', '_meta'].includes(k))
    )
      return fail(-32602, 'Invalid params')
    try {
      const args = Object.hasOwn(params, 'arguments') ? params.arguments : {}
      assertWire(args)
      const raw = JSON.stringify(args)
      if (params.name === read.name) validate('view.open', raw)
      const view = params.name === read.name ? controller.getSnapshot() : await submit(controller, raw)
      return tool(view, !!view.code)
    } catch (e) {
      return tool({ error: failure(e) }, true)
    }
  }
}
