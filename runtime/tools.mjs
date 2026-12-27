// Shape is compiled from the feature declarations. Never copy a private
// snapshot, even when an unrecognized field appears inside a public record.
import { KkwariError } from './host.mjs'

function project(value, schema) {
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new KkwariError('INVALID_OUTPUT')
    const out = {}
    for (const key of schema.required) if (!Object.hasOwn(value, key)) throw new KkwariError('INVALID_OUTPUT')
    for (const key of Object.keys(value)) {
      if (Object.hasOwn(schema.properties, key)) out[key] = project(value[key], schema.properties[key])
    }
    return out
  }
  if (schema.type === 'array') {
    if (!Array.isArray(value)) throw new KkwariError('INVALID_OUTPUT')
    return value.map((item) => project(item, schema.items))
  }
  if (schema.type === 'integer' ? !Number.isSafeInteger(value) : typeof value !== schema.type) {
    throw new KkwariError('INVALID_OUTPUT')
  }
  return value
}

export const publicView = (view, manifest) => project(view, manifest.outputSchema)
export const toolName = (action) => action.replaceAll('.', '_')

function allowed(manifest, scope, profile) {
  return manifest.commands.filter(
    (c) => c.scopes.includes(scope) && (profile.writes === true || c.access !== 'write'),
  )
}

export function toolsFor(manifest, scope, profile) {
  const commands = allowed(manifest, scope, profile)
  const byModule = new Map()
  for (const c of commands) {
    if (!byModule.has(c.module)) byModule.set(c.module, [])
    byModule.get(c.module).push(c.action)
  }
  return commands.map((c) => {
    const module = manifest.modules[c.module]
    const base = manifest.outputSchema.properties
    const actions = byModule.get(c.module)
    const outputSchema = {
      ...manifest.outputSchema,
      properties: {
        phase: { ...base.phase, enum: Object.keys(module.edges) },
        actions: { ...base.actions, items: { type: 'string', enum: actions } },
        code: base.code,
        userGuidance: base.userGuidance,
        ...module.output.properties,
      },
    }
    return {
      name: toolName(c.action),
      description: c.description,
      inputSchema: c.inputSchema,
      outputSchema,
      annotations: {
        readOnlyHint: c.access === 'read',
        destructiveHint: c.access === 'write',
        openWorldHint: false,
      },
    }
  })
}

export function toolAdapter(session, manifest, scope, profile) {
  const tools = toolsFor(manifest, scope, profile)
  const commands = new Map(allowed(manifest, scope, profile).map((c) => [toolName(c.action), c.action]))
  return {
    list: () => ({ tools }),
    call: (command, shown) => invoke('dispatch', command, shown),
    callForm: (command, shown) => invoke('dispatchForm', command, shown),
  }
  async function invoke(method, { name, arguments: args = {} }, shown) {
    const tool = tools.find((t) => t.name === name)
    if (!tool) throw new KkwariError('TOOL_NOT_FOUND')
    const view = await session[method](commands.get(name), args, shown)
    const structuredContent = project(view, tool.outputSchema)
    const choices = tool.outputSchema.properties.actions.items.enum
    structuredContent.actions = view.actions.filter((a) => choices.includes(a))
    return {
      content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
      structuredContent,
      isError: Object.hasOwn(structuredContent, 'code'),
    }
  }
}
