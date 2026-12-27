// Run the real controller without a DOM or a server. The original workflow
// acceptance cases remain the reference for phase and service behavior.
import { createHost, KkwariError } from '../runtime/host.mjs'
import { openController } from '../runtime/bind.mjs'
import { offerFor } from '../runtime/controller.mjs'
import { manifest, active } from './cores.mjs'
import { sandbox, difference, noWait } from './replay.mjs'

export async function drive(pool, module, scenario, target, grants, start = 0) {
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
    for (let i = start; i < steps.length; i++) {
      const step = steps[i]
      fixture.configure(step.faults)
      const before = controller.getSnapshot()
      let rejected
      try {
        const offer = offerFor(controller, { revision: before.revision, action: step.action })
        const result = await controller.send(offer, step.input ?? {})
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

function acceptedFrames(trace) {
  return trace.frames
    .filter((f) => !f.rejected)
    .map(({ view, effect }) => ({ phase: view.phase, ...(effect ? { effect } : {}) }))
}

// Every scenario must be executable through a bound view, even beyond
// the last authored display example. This is a structural check. The
// independently specified grant subsets in views.json remain the policy.
export async function checkProjection(pool, scenario, trace, targets) {
  // Before the first transition a scenario may try other workflows, or
  // deliberately have no permitted opener. The normal verifier has already
  // checked those refusals, which may have neither effects nor state changes.
  const start = scenario.steps.findIndex((s) => !s.reject)
  if (start < 0) return
  const { module } = manifest.commands.find((c) => c.action === scenario.steps[start].action)
  const grants = scenario.scope === 'public' ? [] : manifest.modules[module].view.grants
  const expected = acceptedFrames(trace)
  let first
  for (const target of targets) {
    let actual
    try {
      actual = await drive(pool, module, scenario, target, grants, start)
    } catch (error) {
      return {
        code: 'PROJECTION_MISMATCH', target, path: error.diagnostic?.path ?? '$.steps[' + start + '].action',
        expected: 'bound view', actual: error.diagnostic?.code ?? error.code ?? 'VIEW_FAILED',
      }
    }
    const diff = actual.diff ??
      difference(expected, actual.frames, '$.frames') ??
      (first && difference(first.views, actual.views, '$.views'))
    if (diff) return { code: 'PROJECTION_MISMATCH', target, ...diff }
    first ??= actual
  }
}
