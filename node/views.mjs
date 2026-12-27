// Run the real controller without a DOM or a server. The original workflow
// acceptance cases remain the reference for phase and service behavior.
import { createHost, KkwariError } from '../runtime/host.mjs'
import { openController } from '../runtime/bind.mjs'
import { offerFor } from '../runtime/controller.mjs'
import { controllerRpc, submit } from '../adapters/intents.mjs'
import { MCP_PROTOCOL } from '../adapters/mcp.mjs'
import { manifest, engines, active } from './cores.mjs'
import { viewCases, verifyViews } from './view-cases.mjs'
import { capture, sandbox, difference, noWait } from './lab.mjs'
import { load, names, source } from './scenarios.mjs'
import { prepare } from './guard.mjs'

async function caller(controller, channel) {
  if (channel === 'web') return (msg) => controller.send(offerFor(controller, msg), msg.input)
  if (channel === 'cli') return (msg) => submit(controller, JSON.stringify(msg))
  const rpc = controllerRpc(controller)
  let id = 0
  const ask = async (method, params) => {
    const res = await rpc({ jsonrpc: '2.0', id: ++id, method, params })
    if (res.error) throw new KkwariError('RPC_ERROR')
    return res.result
  }
  await ask('initialize', {
    protocolVersion: MCP_PROTOCOL,
    clientInfo: { name: 'verify', version: '1' },
    capabilities: {},
  })
  await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' })
  const tool = async (name, args) => {
    const out = await ask('tools/call', { name, arguments: args })
    if (out.content[0].text !== JSON.stringify(out.structuredContent)) throw new KkwariError('SPLIT_RESULT')
    if (out.structuredContent.error) throw new KkwariError(out.structuredContent.error.code)
    return out.structuredContent
  }
  if (difference(await tool('view_get', {}), controller.getSnapshot())) throw new KkwariError('INITIAL_DRIFT')
  return (msg) => tool('view_send', msg)
}

export async function drive(pool, module, scenario, target, channel, grants) {
  const { scope, profile = active, initial, steps } = scenario
  const fixture = sandbox(scope, initial)
  const frames = []
  const host = createHost({
    core: pool.create(target),
    perform: fixture.effect,
    wait: noWait,
    strictEffects: true,
    observe(_, { view, effect }) {
      frames.push({ phase: view.phase, ...(effect ? { effect } : {}) })
    },
  })
  const { controller, close } = await openController(host, manifest, { module, grants, scope, profile })
  const views = [controller.getSnapshot()]
  const off = controller.subscribe(() => views.push(controller.getSnapshot()))
  try {
    const call = await caller(controller, channel)
    for (const [i, step] of steps.entries()) {
      fixture.configure(step.faults)
      const before = controller.getSnapshot()
      let rejected
      try {
        const result = await call({ revision: before.revision, action: step.action, input: step.input ?? {} })
        const diff = difference(controller.getSnapshot(), result, '$.steps[' + i + '].result')
        if (diff) return { diff }
        if (result.code === 'FORBIDDEN') rejected = 'FORBIDDEN'
      } catch (e) {
        rejected = e.code ?? 'FAILED'
      }
      if (
        rejected === 'FORBIDDEN' &&
        controller.getSnapshot().code === 'FORBIDDEN' &&
        before !== controller.getSnapshot()
      )
        rejected = undefined
      if (rejected !== step.reject || (step.reject && before !== controller.getSnapshot())) {
        return {
          diff: {
            path: '$.steps[' + i + '].action',
            expected: step.reject ?? 'accepted',
            actual: rejected ?? 'accepted',
          },
        }
      }
    }
    // Different instances have distinct binding IDs. Check the ID did not
    // change mid-run, then compare every per-instance revision exactly.
    const prefix = views[0].revision.split('.')[0] + '.'
    const comparable = views.map((view, index) => {
      if (view.revision !== prefix + (index + 1) && !(view.revision === '' && view.code === 'FORBIDDEN'))
        throw new KkwariError('REVISION_DRIFT')
      return { ...view, revision: view.revision.slice(prefix.length) }
    })
    return { frames, views: comparable, stats: fixture.stats() }
  } finally {
    off()
    await close()
  }
}

export async function checkViews(id, targets = ['native']) {
  const modules = id ? [id] : Object.keys(manifest.modules)
  const files = names().filter((f) =>
    modules.some((m) => f.startsWith(m + '/') || f.startsWith('acceptance/' + m + '/')),
  )
  const pool = engines()
  let runs = 0,
    frames = 0,
    steps = 0,
    requests = 0,
    at = {}
  try {
    // This also checks hashes of reviewed inputs and the independent oracles.
    const { check } = await import('./checker.mjs')
    const base = await check(id)
    if (!base.ok) return { ok: false, error: base.error ?? base.reports.find((r) => !r.ok) }
    prepare(files.map((f) => ['document', source(f)]))
    for (const file of files) {
      const module = file.split('/').at(-2)
      const scenario = load(file)
      const grants = scenario.scope === 'public' ? [] : manifest.modules[module].view.grants
      const control = await capture(pool, scenario)
      const baseline = control.trace.frames
        .filter((f) => !f.rejected)
        .map(({ view, effect }) => ({ phase: view.phase, ...(effect ? { effect } : {}) }))
      let first
      for (const target of targets)
        for (const channel of ['web', 'cli', 'mcp']) {
          at = { file, target, channel }
          const actual = await drive(pool, module, scenario, target, channel, grants)
          const diff =
            actual.diff ??
            difference(baseline, actual.frames, '$.frames') ??
            difference(control.stats, actual.stats, '$.stats') ??
            (first && difference(first, actual))
          if (diff) return { ok: false, ...at, error: diff }
          first ??= actual
          frames += actual.frames.length
          steps += scenario.steps.length
          requests += actual.frames.filter((f) => f.effect).length
          runs++
        }
    }
    const policies = viewCases(
      modules,
      files.map((file) => [file, load(file)]),
    )
    const viewChecks = await verifyViews(pool, policies, targets, ['web', 'cli', 'mcp'])
    return {
      ok: true,
      modules,
      cases: files.length,
      runs,
      frames,
      steps,
      requests,
      policies: policies.length,
      viewChecks,
    }
  } catch (e) {
    return { ok: false, ...at, error: e.diagnostic ?? { code: e.code ?? 'VIEW_FAILED', detail: e.message } }
  } finally {
    pool.close()
  }
}
