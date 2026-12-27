// Only the composition root gets open/close. An adapter cannot allocate an
// engine by subscribing or destroy one by removing its own presentation.
import { deferred } from '../runtime/operation.mjs'
import { taskEndReason } from '../runtime/controller.mjs'
import { disposePage, onLeave } from '../adapters/page.mjs'
import { recoveryFor, trackReceipts } from '../adapters/recovery.mjs'
import { openRealtime } from '../adapters/realtime.mjs'
import { KkwariError } from '../runtime/host.mjs'
import { checkDocument } from './startup.mjs'
import { orderQueries, withQuery } from './query.mjs'
export { openApp } from './query.mjs'
export { readerSlots } from '../runtime/controller.mjs'
export const direct = true
const release = typeof KKWARI_CLIENT_RELEASE === 'undefined' ? undefined : KKWARI_CLIENT_RELEASE
export const guidance = recoveryFor(typeof KKWARI_RECOVERIES === 'undefined' ? [] : KKWARI_RECOVERIES)

export function connectTab(worker, observe = () => {}) {
  const ready = deferred()
  const tabs = new Map()
  const links = new Set()
  let closed
  function close(code = 'CLOSED') {
    if (closed) return
    closed = code
    ready.reject(new KkwariError(code))
    clearTimeout(timer)
    worker.onmessage = worker.onerror = worker.onmessageerror = null
    for (const link of [...links]) link(code)
    worker.terminate()
    tabs.clear()
    if (code !== 'CLOSED') observe({ type: 'terminal', code })
  }
  // Only an explicit owner close is silent. The same code coming back
  // from the Worker before it is ready must leave a retryable screen.
  function fail(code) {
    close(!code || code === 'CLOSED' ? 'WORKER_FAILED' : code)
  }
  const timer = setTimeout(() => close('TIMEOUT'), 9500)
  worker.onerror = worker.onmessageerror = () => close('WORKER_FAILED')
  worker.onmessage = ({ data }) => {
    if (closed) return
    if (!data?.type) return close('INVALID_RESPONSE')
    if (data.type === 'ready') {
      if (data.release !== release) return close('VERSION_MISMATCH')
      clearTimeout(timer)
      ready.resolve(data.identity)
      return observe({ type: 'ready', tab: data.tab, identity: data.identity })
    }
    if (data.type === 'error') return fail(data.code)
    observe(data)
  }
  async function open({ base, transport, signal, trace, onObservers, selectable }) {
    if (closed) throw new KkwariError(closed)
    const key = base.slice(1)
    if (tabs.has(key)) throw new KkwariError('DUPLICATE_OWNER')
    if (signal?.aborted) throw new KkwariError('CLOSED')
    const life = new AbortController()
    function stop(reason) {
      if (tabs.get(key) === stop) tabs.delete(key)
      signal?.removeEventListener('abort', stop)
      const code = signal?.aborted ? signal.reason : reason
      life.abort(code === 'FORBIDDEN' || code === 'EXPIRED' ? code : 'CLOSED')
    }
    signal?.addEventListener('abort', stop, { once: true })
    tabs.set(key, stop)
    function connect({ packet, disconnect, signal }) {
      if (closed) throw new KkwariError(closed)
      let channel
      try {
        channel = new MessageChannel()
        worker.postMessage({ key, transport }, [channel.port2])
      } catch {
        channel?.port1.close()
        channel?.port2.close()
        return disconnect('WORKER_FAILED')
      }
      const { port1 } = channel
      links.add(disconnect)
      port1.onmessageerror = () => disconnect('INVALID_RESPONSE')
      port1.onmessage = ({ data }) => {
        if (data?.failure) return disconnect(data.failure)
        packet(data)
      }
      signal.addEventListener(
        'abort',
        () => {
          links.delete(disconnect)
          port1.postMessage(null)
          port1.close()
        },
        { once: true },
      )
      return (bytes) => port1.postMessage(bytes)
    }
    // Administrative requests have their own one-shot reply port. A link
    // change never occupies a business call ID or the view stream.
    function switchTransport(controller, next) {
      if (life.signal.aborted || closed || taskEndReason(controller)) return Promise.reject(new KkwariError('CLOSED'))
      return new Promise((resolve, reject) => {
        const { port1, port2 } = new MessageChannel()
        const finish = (code) => {
          port1.close()
          life.signal.removeEventListener('abort', cancel)
          if (taskEndReason(controller)) reject(new KkwariError('CLOSED'))
          else if (code === 'OK') resolve()
          else reject(new KkwariError(code))
        }
        const cancel = () => finish('CLOSED')
        life.signal.addEventListener('abort', cancel, { once: true })
        port1.onmessage = ({ data }) => finish(data)
        port1.onmessageerror = () => finish('INVALID_RESPONSE')
        try {
          worker.postMessage({ type: 'relay.link/1', key, transport: next }, [port2])
        } catch {
          port2.close()
          finish('INVALID_INPUT')
        }
      })
    }
    try {
      const owner = await openRealtime({
        // Only the Worker reconnects real network links. Replacing this
        // local port would create a second job after a failed write.
        retries: 0,
        signal: life.signal,
        appSignal: signal,
        connect,
        onObservers,
        trace(event) {
          if (event.kind === 'end') stop(event.code)
          if (event.kind === 'send') observe({ type: 'command', action: event.action, key })
          return trace?.(event)
        },
      })
      return trackReceipts(
        {
          ...withQuery(owner, key === 'shop' && orderQueries(worker, life.signal)),
          close: stop,
          ...(selectable ? { switchTransport: (next) => switchTransport(owner.controller, next) } : {}),
        },
        guidance,
        life.signal,
      )
    } catch (e) {
      stop()
      // Startup failed. Release siblings that already started, but never
      // tear down the tab because a caller cancelled its own task.
      const error = e instanceof KkwariError ? e : new KkwariError('WORKER_FAILED')
      if (!signal?.aborted) fail(error.code)
      throw error
    }
  }
  return Object.freeze({ ready: ready.promise, open, close })
}
let app
let started = false
export async function launch(screen, observe) {
  if (started) throw new KkwariError('DUPLICATE_OWNER')
  // Claim the document before calling platform code. Even a reentrant or
  // failed Worker constructor must not open another session in this document.
  started = true
  checkDocument()
  let worker
  try {
    worker = new Worker('/assets/worker.js', { type: 'module', name: 'kkwari' })
    app = connectTab(worker, (e) => {
      if (e.type === 'terminal') disposePage()
      observe(e)
    })
    onLeave(() => app.close())
    worker.postMessage({ screen, release })
  } catch {
    if (!app) {
      worker?.terminate()
      throw new KkwariError('WORKER_FAILED')
    }
    app.close('WORKER_FAILED')
  }
  return app.ready
}
export const openTask = (options) => app.open(options)
export const openGallery = (options) => openTask({ ...options, selectable: true })
