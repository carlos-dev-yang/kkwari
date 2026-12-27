import { validate } from '../node/guard.mjs'
import { lines } from '../node/lines.mjs'
import { KkwariError } from '../runtime/host.mjs'
import { toolAdapter } from '../runtime/tools.mjs'

export const MCP_PROTOCOL = '2025-11-25'

// Minimal tools-only stdio server. Deployment policy selects the scope before
// initialization. Client metadata and tool arguments cannot change it.
export function mcpSession(session, manifest, scope, profile) {
  const adapter = toolAdapter(session, manifest, scope, profile)
  let state = 'new'
  return async (message) => {
    const { id, method, params = {} } = message ?? {}
    const reply = (result) => ({ jsonrpc: '2.0', id, result })
    const fail = (code, detail) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message: detail } })
    if (
      message?.jsonrpc !== '2.0' ||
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
      if (typeof params?.protocolVersion !== 'string' || typeof params?.clientInfo?.name !== 'string') {
        return fail(-32602, 'Invalid params')
      }
      state = 'initializing'
      return reply({
        protocolVersion: MCP_PROTOCOL,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'kkwari-engine-lab', version: manifest.engineVersion },
        instructions:
          '각 업무가 독립적으로 실행됩니다. 해당 업무의 actions를 따르세요. 도구 이름은 점을 밑줄로 바꿉니다.',
      })
    }
    if (state !== 'open') return fail(-32002, 'Not initialized')
    if (method === 'tools/list') return reply(adapter.list())
    if (method !== 'tools/call') return fail(-32601, 'Method not found')
    if (
      typeof params?.name !== 'string' ||
      Object.keys(params).some((k) => !['name', 'arguments', '_meta'].includes(k))
    ) {
      return fail(-32602, 'Invalid params')
    }
    try {
      const result = await adapter.call(params)
      return reply(result)
    } catch (error) {
      if (error.code === 'TOOL_NOT_FOUND') return fail(-32602, 'Unknown tool')
      const code = error instanceof KkwariError ? error.code : 'INTERNAL_ERROR'
      const tool = adapter.list().tools.find((t) => t.name === params.name)
      const { phase, actions } = session.read(params.name.replaceAll('_', '.'))
      const permitted = tool?.outputSchema.properties.actions.items.enum ?? []
      const structuredContent = { phase, actions: actions.filter((a) => permitted.includes(a)), code }
      return reply({
        isError: true,
        structuredContent,
        content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
      })
    }
  }
}

export async function serveStdio(rpc, input = process.stdin, output = process.stdout) {
  for await (const line of lines(input)) {
    let msg
    try {
      if (line === null) throw new Error()
      msg = validate('json', line)
    } catch {
      output.write(
        JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n',
      )
      continue
    }
    const reply = await rpc(msg)
    if (reply) output.write(JSON.stringify(reply) + '\n')
  }
}
