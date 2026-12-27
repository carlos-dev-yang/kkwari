import { checked } from './guard.mjs'
import { createHost, KkwariError } from '../runtime/host.mjs'
import { connect } from '../runtime/client.mjs'
import { recorder, record, FORMAT, MAX_FRAMES } from '../runtime/trace.mjs'
import { toolName } from '../runtime/tools.mjs'
import { bind } from '../adapters/web.mjs'
import { cliCall } from '../adapters/cli.mjs'
import { mcpSession, MCP_PROTOCOL } from '../adapters/mcp.mjs'
import { fixtures } from '../backend/router.mjs'
import { active, manifest, common } from './cores.mjs'

export const noWait = async () => {}

// This fixture controls the world, never the state machine. Test data cannot
// attach URLs, callbacks, database identifiers, or an executable expression.
export function sandbox(scope, initial = {}) {
  const service = fixtures(scope, initial)
  let settings = {}
  const effect = ({ action, input }) => service.handle({ action, input }, settings)
  const configure = (arg = {}) => {
    settings = checked('faults', arg)
    if (settings.elapseMs !== undefined) service.advance(settings.elapseMs)
    if (settings.revoke === true) service.revoke()
  }
  return { effect, configure, stats: service.stats }
}

export async function openLab(
  pool,
  { scope = 'propose', profile = active, target = 'native', initial, perform, observe, wait = noWait } = {},
) {
  const fixture = perform ? null : sandbox(scope, initial)
  const host = createHost({
    core: pool.create(target),
    perform: perform ?? fixture.effect,
    strictEffects: fixture !== null,
    wait,
    observe,
  })
  const session = await connect(host, { scope, profile, wireId: manifest.wireId })
  return { session, fixture }
}

// Exercise the actual protocol adapters, including the JSONL parser and
// JSON-RPC lifecycle. The review scope is available here only for offline
// fixtures; the live stdio entry point grants at most 'propose'.
export async function makeCaller(channel, session, scope, profile) {
  if (channel === 'web') return async (cmd) => common(await bind(session, cmd.action, cmd.input).run())
  if (channel === 'cli') return async (cmd) => common(await cliCall(session, JSON.stringify(cmd)))
  if (channel !== 'ai') throw new KkwariError('UNKNOWN_CHANNEL')
  const rpc = mcpSession(session, manifest, scope, profile)
  let id = 0
  const request = async (method, params) => {
    const response = await rpc({ jsonrpc: '2.0', id: ++id, method, params })
    if (response.error) throw new KkwariError('MCP_' + response.error.code)
    return response.result
  }
  await request('initialize', {
    protocolVersion: MCP_PROTOCOL,
    capabilities: {},
    clientInfo: { name: 'replay', version: '1' },
  })
  await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' })
  const { tools } = await request('tools/list')
  return async (cmd) => {
    const name = toolName(cmd.action)
    if (!tools.some((t) => t.name === name)) throw new KkwariError('NOT_ALLOWED')
    const before = session.read()
    const reply = await request('tools/call', { name, arguments: cmd.input })
    if (reply.isError && session.read() === before) throw new KkwariError(reply.structuredContent.code)
    return reply.structuredContent
  }
}

// Explicitly expected refusals produce an observation, never a transition.
// Rejecting a command after changing the view is a failing test.
async function attempt(session, call, command, expect, trace) {
  const before = session.read()
  try {
    const result = await call(command)
    return { result }
  } catch (e) {
    if (!expect || before !== session.read() || !['NOT_ALLOWED', 'INVALID_INPUT'].includes(e.code)) throw e
    if (trace.frames.length >= MAX_FRAMES) throw new KkwariError('TRACE_LIMIT')
    trace.frames.push({ ...record({ type: 'dispatch', ...command }, { view: before }), rejected: e.code })
    return { result: common(before), rejected: e.code }
  }
}

export async function capture(pool, scenario, target = 'native', channel) {
  scenario = checked('scenario', scenario)
  const { trace, observe } = recorder()
  const { session, fixture } = await openLab(pool, { ...scenario, target, observe })
  try {
    const call = channel
      ? await makeCaller(channel, session, scenario.scope, scenario.profile ?? active)
      : async ({ action, input }) => common(await session.dispatch(action, input))
    let diff
    for (const [index, step] of scenario.steps.entries()) {
      fixture.configure(step.faults)
      const cmd = { action: step.action, input: step.input ?? {} }
      let result
      try {
        result = await attempt(session, call, cmd, step.reject, trace)
      } catch (e) {
        const view = session.read()
        const code = e.code ?? 'FAILED'
        return {
          trace,
          aborted: true,
          diff: {
            code,
            path: '$.steps[' + index + '].' + (code === 'INVALID_INPUT' ? 'input' : 'action'),
            expected: step.reject ?? 'accepted',
            actual: code,
            phase: view.phase,
            actions: view.actions,
          },
        }
      }
      if (result.rejected !== step.reject) {
        diff = {
          path: '$.steps[' + index + '].reject',
          expected: step.reject,
          actual: result.rejected ?? 'accepted',
        }
        break
      }
      diff = difference(common(session.read()), result.result, '$.steps[' + index + '].result')
      if (!diff && step.expect !== undefined)
        diff = difference(step.expect, result.result, '$.steps[' + index + '].expect')
      if (diff) break
    }
    return { trace, stats: fixture.stats(), final: common(session.read()), diff }
  } finally {
    await session.close()
  }
}

// Return a stable first difference, never a vague equality failure.
export function difference(expected, actual, path = '$') {
  if (Object.is(expected, actual)) return null
  if (
    !expected ||
    !actual ||
    typeof expected !== 'object' ||
    typeof actual !== 'object' ||
    Array.isArray(expected) !== Array.isArray(actual)
  )
    return { path, expected, actual }
  const keys = new Set([...Object.keys(expected), ...Object.keys(actual)])
  for (const k of keys) {
    const child = path + (Array.isArray(expected) ? '[' + k + ']' : '.' + k)
    if (!Object.hasOwn(expected, k) || !Object.hasOwn(actual, k)) {
      return {
        path: child,
        expected: Object.hasOwn(expected, k) ? expected[k] : '<missing>',
        actual: Object.hasOwn(actual, k) ? actual[k] : '<missing>',
      }
    }
    const diff = difference(expected[k], actual[k], child)
    if (diff) return diff
  }
  return null
}

export function summarize(trace) {
  return {
    phases: trace.frames.map((f) => f.view.phase),
    effects: trace.frames.filter((f) => f.effect).map((f) => f.effect.action),
    inputs: trace.frames.filter((f) => f.event.type === 'dispatch').length,
    final: common(trace.frames.at(-1).view),
  }
}

export async function replay(pool, trace, channel, target) {
  const frames = trace?.frames
  if (
    trace?.format !== FORMAT ||
    !Array.isArray(frames) ||
    !frames.length ||
    frames.length > MAX_FRAMES ||
    frames[0].event?.type !== 'open' ||
    frames.at(-1).effect ||
    !frames.every((f) => f.event && f.view && typeof f.view.phase === 'string')
  ) {
    throw new KkwariError('INVALID_TRACE')
  }
  const { scope, profile } = frames[0].event
  const actual = recorder()
  const replies = frames.filter((f) => f.event.type === 'settle').map((f) => f.event.response)
  let cursor = 0
  const perform = () => {
    // The extra effect is already in the trace and will fail comparison.
    if (cursor >= replies.length) return { kind: 'failure', code: 'INVALID_RESPONSE' }
    return replies[cursor++]
  }
  const { session } = await openLab(pool, { scope, profile, target, perform, observe: actual.observe })
  const outputs = []
  let error
  try {
    const call = await makeCaller(channel, session, scope, profile)
    for (const { event, rejected } of frames) {
      if (event.type !== 'dispatch') continue
      const { result: output } = await attempt(
        session,
        call,
        { action: event.action, input: event.input },
        rejected,
        actual.trace,
      )
      outputs.push(output)
      const projectionError = difference(
        common(session.read()),
        output,
        '$.output[' + (outputs.length - 1) + ']',
      )
      if (projectionError) {
        error = projectionError
        break
      }
    }
  } catch (e) {
    error = { path: '$.frames[' + actual.trace.frames.length + ']', code: e.code ?? 'FAILED' }
  } finally {
    await session.close()
  }
  const diff = difference(trace, actual.trace) ?? error
  return { channel, target, ok: !diff, ...(diff ? { diff } : {}), ...summarize(actual.trace), outputs }
}

export async function compare(pool, trace, targets = ['native', 'wasm']) {
  const results = []
  for (const target of targets) {
    for (const channel of ['web', 'cli', 'ai']) results.push(await replay(pool, trace, channel, target))
  }
  return { ok: results.every((r) => r.ok), results }
}
