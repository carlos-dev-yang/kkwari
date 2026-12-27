// One reply port per call. No query enters relay.stream or creates a
// subscription. Closing the owner also invalidates retained query functions.
import { deferred } from '../runtime/operation.mjs'
import { openApp as composeApp } from '../runtime/app.mjs'
import { taskEndReason } from '../runtime/controller.mjs'
import { assertWire, KkwariError } from '../runtime/host.mjs'
import { queryDeadlineMs, queryLimit } from './query-limits.mjs'

function freeze(value) {
  if (value && typeof value === 'object') {
    for (const part of Object.values(value)) freeze(part)
    Object.freeze(value)
  }
  return value
}

// Options are transport controls, never part of the business input. Check
// the native brand without invoking a user-supplied getter or duck type.
function cancellation(options, signalAPI) {
  if (options === undefined) return
  let signal, aborted
  try {
    const proto = Object.getPrototypeOf(options)
    if (proto !== Object.prototype && proto !== null) throw TypeError()
    const keys = Reflect.ownKeys(options)
    if (!keys.length) return
    if (keys.length !== 1 || keys[0] !== 'signal') throw TypeError()
    const field = Object.getOwnPropertyDescriptor(options, 'signal')
    if (!field.enumerable || !Object.hasOwn(field, 'value')) throw TypeError()
    signal = field.value
    if (signal === undefined) return
    // Some hosts implement the getter with copyable instance fields.
    // Reject shallow copies and objects inheriting a live signal as well.
    const prototype = Object.getPrototypeOf(signal)
    if (!Object.getOwnPropertyDescriptor(prototype, 'aborted')?.get) throw TypeError()
    aborted = Reflect.get(signalAPI, 'aborted', signal)
  } catch {
    throw new KkwariError('INVALID_INPUT')
  }
  if (aborted) throw new KkwariError('CANCELLED')
  return signal
}

// Preserve the original binding even when an app forwards the same query
// object or a caller retained its function before attaching a renderer.
const issuers = new WeakMap()
export function orderQueries(worker, owner) {
  let sequence = 0
  const pending = new Set()
  const signalAPI = Object.getPrototypeOf(owner)
  // A pre-opened shop can outlive the app signal. Its task is retired
  // synchronously, even before the shop's own abort handlers are called.
  function ended() {
    const code = taskEndReason(issuers.get(orderHistory)) ?? owner.reason
    if (code === 'FORBIDDEN' || code === 'EXPIRED') return code
    if (owner.aborted || code) return 'CLOSED'
  }
  async function orderHistory(input = { cursor: 'first' }, options) {
    const reason = ended()
    if (reason) throw new KkwariError(reason)
    const signal = cancellation(options, signalAPI)
    // Another listener may have stopped the abort event. Recheck the
    // native state before refusing a slot and before delivering any reply.
    if (pending.size >= queryLimit) for (const check of pending) check()
    if (pending.size >= queryLimit) throw new KkwariError('BUSY')
    assertWire(input)
    const interruptedBeforeOpen = interrupted()
    if (interruptedBeforeOpen) throw new KkwariError(interruptedBeforeOpen)
    const call = ++sequence
    let channel
    try {
      channel = new MessageChannel()
    } catch {
      throw new KkwariError('TRANSPORT')
    }
    const { port1, port2 } = channel
    const result = deferred()
    function interrupted() {
      const reason = ended()
      if (reason) return reason
      try {
        if (signal && Reflect.get(signalAPI, 'aborted', signal)) return 'CANCELLED'
      } catch {
        return 'INVALID_INPUT'
      }
    }
    function stop() {
      const code = interrupted()
      if (code) finish(code, undefined, true)
    }
    pending.add(stop)
    const timer = setTimeout(() => finish('TRANSPORT', undefined, true), queryDeadlineMs)
    function finish(error, value, interrupt = false) {
      if (!pending.delete(stop)) return
      error = interrupted() ?? error
      clearTimeout(timer)
      owner.removeEventListener('abort', stop)
      try {
        if (signal) signalAPI.removeEventListener.call(signal, 'abort', stop)
      } catch {
        // A revoked wrapper must not strand either port or its promise.
        error ??= 'INVALID_INPUT'
      }
      port1.onmessage = port1.onmessageerror = null
      if (interrupt) {
        // Use the same FIFO as the next admission. A per-call port may
        // deliver its cancel after a replacement has already been refused.
        try {
          worker.postMessage({ type: 'relay.query/1', key: 'shop', cancel: call }, [])
        } catch {
          try {
            port1.postMessage({ cancel: call })
          } catch {
            // The Worker also enforces a deadline on each admitted call.
          }
        }
      }
      port1.close()
      port2.close()
      if (error) result.reject(new KkwariError(error))
      else result.resolve(value)
    }
    const malformed = () => finish('INVALID_RESPONSE', undefined, true)
    port1.onmessageerror = malformed
    port1.onmessage = ({ data }) => {
      if (Array.isArray(data) || data?.call !== call || Object.keys(data).length !== 2) return malformed()
      if (typeof data.error === 'string' && data.error) return finish(data.error)
      if (!data.value || typeof data.value !== 'object' || Array.isArray(data.value)) return malformed()
      try {
        assertWire(data.value)
        finish(undefined, freeze(data.value))
      } catch {
        malformed()
      }
    }
    try {
      owner.addEventListener('abort', stop, { once: true })
      if (signal) signalAPI.addEventListener.call(signal, 'abort', stop, { once: true })
      const code = interrupted()
      if (code) finish(code)
      else worker.postMessage({ type: 'relay.query/1', key: 'shop', call, input }, [port2])
    } catch {
      finish('TRANSPORT')
    }
    return result.promise
  }
  return Object.freeze({ orderHistory })
}

export function withQuery(owner, query) {
  if (!query) return owner
  const invoke = Object.getOwnPropertyDescriptor(query, 'orderHistory')?.value
  if (typeof invoke === 'function' && !issuers.has(invoke)) issuers.set(invoke, owner.controller)
  return Object.freeze({ ...owner, controller: Object.freeze({ ...owner.controller, query }) })
}

// Keep composition-specific capabilities out of the shared stream controller.
export async function openApp(openers, options) {
  if (typeof openers.shop !== 'function') return composeApp(openers, options)
  let query
  const app = await composeApp(
    {
      ...openers,
      async shop(signal) {
        const owner = await openers.shop(signal)
        query = owner?.controller?.query
        return owner
      },
    },
    options,
  )
  return withQuery(app, query)
}
