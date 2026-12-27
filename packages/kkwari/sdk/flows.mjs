import { confirmed as accepted, recoveryFor, trackReceipts } from './adapters/recovery.mjs'
import { KkwariError } from './runtime/host.mjs'

// Prepare once per document. Only names and roles come from the build. A
// call always needs the exact capability that the running engine published.
export function workflows({ modules, commands = [] }) {
  const receipts = new WeakSet()
  const tasks = new Map()
  for (const id of modules) {
    const declared = commands.filter((c) => c.module === id)
    const checks = new Set(declared.map((c) => c.recover).filter(Boolean))
    tasks.set(id, {
      names: new Map(declared.map((c) => [c.action, c])),
      checks,
      guidance: recoveryFor(checks),
    })
  }

  // Wrap each owner before composition so both controller.send and a flow
  // can finish the same pending write. No subscriber or command is added.
  function track(id, owner, signal) {
    const { names, checks, guidance } = tasks.get(id)
    const task = checks.size ? trackReceipts(owner, guidance, signal) : owner
    const source = task.controller
    async function send(offer, input, lifetime) {
      const receipt = await source.send(offer, input, lifetime)
      const expected = names.get(offer.action)?.recover
      // An unrelated recovery in this module cannot confirm this write.
      if (!receipt.code || (expected && guidance(receipt).retry?.action === expected))
        receipts.add(receipt)
      return receipt
    }
    return { ...task, controller: Object.freeze({ ...source, send }) }
  }

  function expose(controller, signal) {
    const flows = Object.create(null)
    for (const [id, { names, checks }] of tasks) {
      // An unrelated slot can change the app snapshot. Reuse the whole
      // view then, and reuse individual handles across unchanged offers.
      function project(lifetime) {
        const views = new WeakMap()
        const handles = new WeakMap()
        return controller.select((snapshot) => {
          if (!Object.hasOwn(snapshot, id)) return
          const frame = snapshot[id]
          if (views.has(frame)) return views.get(frame)
          const { rows, busy, revision, code } = frame
          const actions = Object.create(null)
          const view = { row: rows[0], rows, actions, busy, revision, ...(code && { code }) }
          const recovery = []
          for (const offer of frame.actions) {
            const { action, access } = offer
            const entry = names.get(action)
            if (!entry || entry.access !== access) continue
            if (!handles.has(offer)) {
              const run = (input) => lifetime?.aborted
                ? Promise.reject(new KkwariError('STALE_VIEW'))
                : controller.send(offer, input, lifetime)
              handles.set(offer, Object.freeze(Object.assign(run, { action, access })))
            }
            const call = handles.get(offer)
            actions[entry.key] = call
            if (entry.refresh) view.refresh = call
            if (checks.has(action) && access === 'read' && !entry.inputSchema.required.length)
              recovery.push(call)
          }
          if (recovery.length === 1) view.recovery = recovery[0]
          views.set(frame, view)
          return view
        }, { lifetime })
      }
      function attach() {
        const scope = new AbortController()
        return Object.freeze({ ...project(scope.signal), detach: () => scope.abort() })
      }
      flows[id] = Object.freeze({ ...project(), attach })
    }
    async function confirmed(receipt, lifetime) {
      if (!receipts.has(receipt) || signal.aborted) return false
      return await accepted(receipt, lifetime) && !signal.aborted && !lifetime?.aborted
    }
    return { flows: Object.freeze(flows), confirmed }
  }
  return { track, expose }
}
