import { deferred } from '../runtime/operation.mjs'
import { taskLifetime } from '../runtime/controller.mjs'
import { KkwariError } from '../runtime/host.mjs'

// The generated catalogue identifies read-only recovery commands. The
// engine, at this revision, must also offer the exact action. Never guess
// between multiple reads or synthesize a new descriptor from a name.
export function recoveryFor(actions) {
  const receipts = new Set(actions)
  return function guidance(view) {
    const reads = view.actions.filter(
      (a) =>
        a.access === 'read' && Array.isArray(a.inputSchema?.required) && a.inputSchema.required.length === 0,
    )
    const checks = reads.filter((a) => receipts.has(a.action))
    const offered = checks.length ? checks : reads
    return {
      confirming: checks.length > 0,
      retry: !view.busy && view.code && offered.length === 1 ? offered[0] : undefined,
    }
  }
}

// A submission may lose its response and the engine's own follow-up read.
// Associate the original immutable receipt with that task's one pending
// confirmation. This never issues a command, listens to snapshots, stores
// input or changes the return value of send(). There is no global queue.
const confirmations = new WeakMap()

export function trackReceipts(owner, guidance, signal) {
  const source = owner.controller
  let pending,
    closed = signal?.aborted
  function finish(confirmed = false) {
    pending?.life?.removeEventListener('abort', invalidate)
    pending?.resolve(confirmed)
    pending = undefined
  }
  function invalidate() {
    finish()
  }
  function close() {
    closed = true
    signal?.removeEventListener('abort', close)
    finish()
  }
  if (!closed) signal?.addEventListener('abort', close, { once: true })
  function requireLive(life) {
    if (life?.aborted || closed) throw new KkwariError(life?.reason ?? 'CLOSED')
  }
  async function send(offer, input, lifetime) {
    const life = taskLifetime(source)
    requireLive(life)
    const receipt = await source.send(offer, input, lifetime)
    requireLive(life)
    // Only correlate a read that Rust offered on this particular terminal
    // frame. History identifies its name, it can never be used for dispatch.
    const guide = receipt.code && receipt.actions ? guidance(receipt) : null
    const check = guide?.confirming ? guide.retry?.action : undefined
    // Guidance may reenter the owner. An already aborted signal would
    // never fire again to settle a newly registered confirmation.
    requireLive(life)
    if (pending) {
      const match = offer.access === 'read' && offer.action === pending.action
      if (!match || check !== pending.action) finish(match && !receipt.code)
    }
    if (offer.access === 'write' && check) {
      pending = { action: check, life, ...deferred() }
      life?.addEventListener('abort', invalidate, { once: true })
      confirmations.set(receipt, pending.promise)
    }
    return receipt
  }
  return Object.freeze({
    ...owner,
    controller: Object.freeze({ ...source, send }),
    close() {
      close()
      return owner.close()
    },
  })
}

// Only presentation feedback waits. Unmounting one form does not cancel a
// submitted write or the ability of another renderer to request its status.
export async function confirmed(receipt, signal) {
  if (signal?.aborted) return false
  const wait = confirmations.get(receipt)
  if (!wait) return !receipt.code
  if (!signal) return wait
  const cancel = deferred()
  const abort = () => cancel.resolve(false)
  signal.addEventListener('abort', abort, { once: true })
  try {
    const accepted = await Promise.race([wait, cancel.promise])
    return !signal.aborted && accepted
  } finally {
    signal.removeEventListener('abort', abort)
  }
}
