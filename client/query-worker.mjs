// The tab owns a single bound reader per store. Only its Rust plan may
// select the action, HTTP endpoint, service input and returned columns.
import { deferred, joinSignals } from '../runtime/operation.mjs'
import { folioHttp } from '../adapters/folio-http.mjs'
import { KkwariError } from '../runtime/host.mjs'
import { queryDeadlineMs, queryLimit } from './query-limits.mjs'

const readers = new WeakMap()
function state(read) {
  if (!readers.has(read)) readers.set(read, { active: new Map() })
  return readers.get(read)
}

export function historyReader({ core, origin, request, signal, stop }) {
  const perform = folioHttp({
    url: origin, core, request,
    denied(code) {
      if (!signal.aborted) stop(code)
    },
  })
  async function read(input, cancel) {
    const { signal: life, dispose } = joinSignals(signal, cancel)
    try {
      life.throwIfAborted()
      const action = 'market.history'
      const plan = core.query(action, input)
      const reply = await perform(plan, life).catch(() => ({ kind: 'failure', code: 'TRANSPORT' }))
      life.throwIfAborted()
      return core.query(action, plan.input, reply)
    } finally {
      dispose()
    }
  }
  state(read).owner = signal
  return read
}

// A failed transfer must not throw out of a Worker event handler. A second
// small envelope can still cross if only the payload failed to clone.
function respond(port, call, error, value) {
  try {
    if (error !== 'CANCELLED') port.postMessage(error ? { call, error } : { call, value })
  } catch {
    try {
      port.postMessage({ call, error: error || 'TRANSPORT' })
    } catch {
      // Both ends have their own deadline in case the port is gone.
    }
  } finally {
    port.close()
  }
}

const validCall = (n) => Number.isSafeInteger(n) && n > 0
export async function serveQuery(data, port, read) {
  const call = data?.call
  const known = !Array.isArray(data) && data?.type === 'relay.query/1' && data.key === 'shop'
  if (!port) {
    if (known && validCall(data.cancel) && Object.keys(data).length === 3)
      readers.get(read)?.active.get(data.cancel)?.('CANCELLED')
    return
  }
  if (!known || !validCall(call) || !Object.hasOwn(data, 'input') || Object.keys(data).length !== 4)
    return respond(port, call, 'INVALID_INPUT')
  if (!read) return respond(port, call, 'NOT_ALLOWED')
  const { active, owner } = state(read)
  const ended = () => (owner.reason === 'FORBIDDEN' ? 'FORBIDDEN' : 'CLOSED')
  if (owner?.aborted) return respond(port, call, ended())
  if (active.has(call) || active.size >= queryLimit) return respond(port, call, 'BUSY')

  const life = new AbortController()
  const done = deferred()
  // Reclaim the slot and port immediately, even if the HTTP adapter ignores
  // abort. An old callback cannot finish a later call with the same ID.
  function finish(error, value) {
    if (active.get(call) !== cancel) return
    active.delete(call)
    clearTimeout(timer)
    owner?.removeEventListener('abort', close)
    port.onmessageerror = port.onmessage = null
    if (error) life.abort()
    respond(port, call, error, value)
    done.resolve()
  }
  const cancel = (code) => finish(code)
  const close = () => cancel(ended())
  const fail = (e) => cancel(e instanceof KkwariError ? e.code : 'TRANSPORT')
  const timer = setTimeout(() => cancel('TRANSPORT'), queryDeadlineMs)
  active.set(call, cancel)
  owner?.addEventListener('abort', close, { once: true })
  port.onmessageerror = () => cancel('INVALID_RESPONSE')
  port.onmessage = ({ data }) => {
    if (!Array.isArray(data) && data?.cancel === call && Object.keys(data).length === 1) cancel('CANCELLED')
  }
  try {
    Promise.resolve(read(data.input, life.signal)).then((value) => finish(undefined, value), fail)
  } catch (e) {
    fail(e)
  }
  return done.promise
}
