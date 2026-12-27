import { checked } from './guard.mjs'
import { createHost, KkwariError } from '../runtime/host.mjs'
import { connect } from '../runtime/client.mjs'
import { recorder, record, FORMAT, MAX_FRAMES } from '../runtime/trace.mjs'
import { fixtures } from './fixtures/router.mjs'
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

async function openSession(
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

// Explicitly expected refusals produce an observation, never a transition.
// Rejecting a command after changing the view is a failing test.
async function attempt(session, command, expect, trace) {
  const before = session.read()
  try {
    const result = common(await session.dispatch(command.action, command.input))
    return { result }
  } catch (e) {
    if (!expect || before !== session.read() || !['NOT_ALLOWED', 'INVALID_INPUT'].includes(e.code)) throw e
    if (trace.frames.length >= MAX_FRAMES) throw new KkwariError('TRACE_LIMIT')
    trace.frames.push({ ...record({ type: 'dispatch', ...command }, { view: before }), rejected: e.code })
    return { result: common(before), rejected: e.code }
  }
}

export async function capture(pool, scenario, target) {
  scenario = checked('scenario', scenario)
  const { trace, observe } = recorder()
  const { session, fixture } = await openSession(pool, { ...scenario, target, observe })
  try {
    let diff
    for (const [index, step] of scenario.steps.entries()) {
      fixture.configure(step.faults)
      const cmd = { action: step.action, input: step.input ?? {} }
      let result
      try {
        result = await attempt(session, cmd, step.reject, trace)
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
    return { trace, stats: fixture.stats(), diff }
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

async function replay(pool, trace, target) {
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
  const { session } = await openSession(pool, { scope, profile, target, perform, observe: actual.observe })
  let outputIndex = 0
  let error
  try {
    for (const { event, rejected } of frames) {
      if (event.type !== 'dispatch') continue
      const { result: output } = await attempt(
        session,
        { action: event.action, input: event.input },
        rejected,
        actual.trace,
      )
      const projectionError = difference(
        common(session.read()),
        output,
        '$.output[' + outputIndex++ + ']',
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
  return { target, ok: !diff, ...(diff ? { diff } : {}) }
}

export async function compare(pool, trace, targets = ['native', 'wasm']) {
  const results = []
  // Replay the same inputs and recorded replies once per engine. The installed
  // CLI and MCP have separate tests against the public controller.
  for (const target of targets) results.push(await replay(pool, trace, target))
  return { ok: results.every((r) => r.ok), results }
}
