// One eager replica, independent of framework lifetimes. The callers of
// connect own the network. A renderer is given only the frozen controller.
import { deferred } from '../runtime/operation.mjs'
import { openingGroup, remoteChannel } from '../runtime/controller.mjs'
import { KkwariError } from '../runtime/host.mjs'
import { decodeFrame } from './stream-codec.mjs'
import { streamProtocol as protocol, heartbeatMs, intentLimit } from '../runtime/stream.mjs'

const bad = () => {
  throw new KkwariError('INVALID_RESPONSE')
}

export function openRealtime(options) {
  return timedRealtime(options, globalThis)
}

// The installed document owner can suspend its clock in the back-forward
// cache. All deadlines, retries and cleanup still belong to this one link.
export function timedRealtime({
  connect,
  signal,
  appSignal = signal,
  trace,
  onObservers,
  retries = 6,
  backoff = 180,
  timeout = 15000,
  idle = heartbeatMs * 3,
} = {}, timers) {
  if (
    typeof connect !== 'function' ||
    ![retries, backoff, timeout, idle].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    !timeout ||
    !idle
  )
    throw new KkwariError('INVALID_INPUT')
  const utf8 = new TextEncoder()
  const first = deferred()
  let store,
    current,
    generation = 0,
    failures = 0,
    timer,
    ended = false
  function record(kind, detail = {}) {
    try {
      const output = trace?.(Object.freeze({ kind, generation, ...detail }))
      if (typeof output?.then === 'function')
        Promise.resolve(output).catch(() => console.error('kkwari diagnostic observer failed'))
    } catch {
      console.error('kkwari diagnostic observer failed')
    }
  }
  // Inspect transport liveness without attaching a view listener or exposing
  // a connection ID, an offer, the payload, or any customer identifier.
  function inspect() {
    // A live Worker port can publish a revisioned offline view while its
    // upstream reconnects. A retired replica has no revision at all.
    const view = store?.latest()
    return Object.freeze({
      generation,
      seq: current?.seq ?? 0,
      observers: store?.observers() ?? 0,
      connected: !!current?.id && !!view?.revision && view.code !== 'RECONNECTING',
      pending: !!current?.pending,
    })
  }
  function close() {
    stop('CLOSED')
  }
  function stop(code) {
    if (ended) return
    ended = true
    timers.clearTimeout(timer)
    signal?.removeEventListener('abort', close)
    // Retire the session before connect() can observe an aborted link.
    if (store) store.end(code)
    else {
      openingGroup(appSignal)?.reject(code)
      first.reject(new KkwariError(code))
    }
    if (current) release(current, code)
    record('end', { code })
  }
  function release(link, code, reconnect = false) {
    current = undefined
    timers.clearTimeout(link.watchdog)
    timers.clearTimeout(link.commandTimer)
    if (reconnect) store?.reset('RECONNECTING')
    link.life.abort()
    const pending = link.pending
    link.pending = undefined
    if (pending) {
      const unknown = pending.write && !['FORBIDDEN', 'CLOSED', 'EXPIRED'].includes(code)
      pending.reject(new KkwariError(unknown ? 'RESULT_UNKNOWN' : code))
    }
  }
  function down(link, code = 'DISCONNECTED') {
    if (!link || current !== link || ended) return
    if (!['DISCONNECTED', 'UNAVAILABLE', 'TIMEOUT', 'INVALID_SEQUENCE'].includes(code) || failures >= retries)
      return stop(code)
    release(link, code, true)
    if (ended) return
    const wait = Math.min(backoff * 2 ** failures++, 4000)
    record('retry', { code, wait })
    if (!ended) timer = timers.setTimeout(start, wait)
  }
  function arm(link, ms) {
    timers.clearTimeout(link.watchdog)
    link.watchdog = timers.setTimeout(() => down(link, 'TIMEOUT'), ms)
  }
  function invoke(intent) {
    const link = current
    if (!link?.id || ended) throw new KkwariError('DISCONNECTED')
    const call = link.call + 1
    const bytes = JSON.stringify({ protocol, call, ...intent })
    if (utf8.encode(bytes).length > intentLimit) throw new KkwariError('TOO_LARGE')
    link.call = call
    const pending = deferred()
    const write = store.latest().actions.find((a) => a.action === intent.action)?.access === 'write'
    link.pending = { ...pending, write }
    link.commandTimer = timers.setTimeout(() => down(link, 'TIMEOUT'), timeout)
    record('send', { action: intent.action, call })
    if (current !== link || !link.pending) return pending.promise
    // A diagnostic can revoke this task before an asynchronous owner
    // actually closes its connection. Never cross that send boundary.
    const latest = store.latest()
    if (!latest.revision) {
      stop(latest.code)
      return pending.promise
    }
    function failed(error) {
      // A POST acknowledgement may arrive after its independently issued
      // settlement. It has no authority to undo that or cancel a later call.
      if (!link.pending || link.call !== call) return
      const code = error?.code
      down(link, code === 'FORBIDDEN' || code === 'EXPIRED' ? code : 'DISCONNECTED')
    }
    try {
      Promise.resolve(link.send(bytes, link.id)).catch(failed)
    } catch (error) {
      failed(error)
    }
    return pending.promise
  }
  function receive(link, raw, eventId) {
    if (current !== link || ended) return
    const p = decodeFrame(raw)
    if (
      (link.id !== undefined && link.id !== p.id) ||
      (!link.id && !['view', 'end'].includes(p.kind)) ||
      (eventId !== undefined && eventId !== p.id + '/' + p.seq)
    )
      bad()
    if (p.seq !== link.seq + 1) throw new KkwariError('INVALID_SEQUENCE')
    link.seq = p.seq
    arm(link, idle)
    if (p.kind === 'end') return down(link, p.code)
    // A first frame followed by an immediate disconnect is not a healthy
    // connection. Only a full heartbeat replenishes the retry budget.
    if (p.kind === 'ping') {
      failures = 0
      return
    }
    if (p.kind === 'view') {
      const next = p.view
      if (p.settles !== undefined) {
        // Keep one immutable candidate for the active command. Automatic
        // observations after this one need no history, regardless of rate.
        if (!link.pending || link.pending.receipt || p.settles !== link.call) bad()
        link.pending.receipt = { at: p.seq, view: next }
      }
      const previous = store?.latest()
      const opening = link.id === undefined
      link.id = p.id
      if (!opening && previous?.revision === next.revision) {
        if (JSON.stringify(previous.actions) !== JSON.stringify(next.actions)) bad()
        // A clock tick or another voter's counts can leave an offer valid.
        next.actions = previous.actions
      }
      if (!store) {
        store = remoteChannel(next, invoke, onObservers)
        openingGroup(appSignal)?.claim(store.controller)
        first.resolve(Object.freeze({ controller: store.controller, close, inspect }))
      } else store.update(next)
      record('view', {
        seq: p.seq,
        busy: next.busy,
        source: next.rows[0]?.sequence,
        ...(p.settles ? { settles: p.settles } : {}),
      })
      return
    }
    const pending = link.pending
    if (!pending || p.call !== link.call) bad()
    if (p.kind === 'rejected') {
      if (pending.receipt) bad()
      pending.reject(Object.assign(new KkwariError(p.code), p.path ? { path: p.path } : {}))
    } else if (p.kind === 'result') {
      if (pending.receipt?.at !== p.at) bad()
      pending.resolve(pending.receipt.view)
    } else bad()
    timers.clearTimeout(link.commandTimer)
    link.pending = undefined
    record(p.kind, { seq: p.seq, call: p.call, at: p.at, code: p.code })
  }
  function start() {
    if (ended) return
    const link = { life: new AbortController(), seq: 0, call: 0 }
    generation++
    current = link
    arm(link, timeout)
    // A custom channel may supply a snapshot synchronously, or respond
    // inside send(). Keep callbacks ordered until its sender is installed.
    const inbox = []
    let receiving = false
    function drain() {
      if (receiving || !link.send) return
      receiving = true
      try {
        while (inbox.length && current === link) receive(link, ...inbox.shift())
      } catch (e) {
        down(link, e.code === 'INVALID_SEQUENCE' ? e.code : 'INVALID_RESPONSE')
      } finally {
        receiving = false
        inbox.length = 0
      }
    }
    try {
      link.send = connect({
        signal: link.life.signal,
        packet(raw, id) {
          if (current !== link || ended) return
          if (inbox.length >= 32) return down(link, 'TOO_LARGE')
          inbox.push([raw, id])
          drain()
        },
        disconnect: (code) => down(link, code),
      })
      if (typeof link.send !== 'function') return down(link, 'INVALID_INPUT')
      drain()
    } catch {
      down(link)
    }
  }
  if (signal?.aborted) close()
  else {
    signal?.addEventListener('abort', close, { once: true })
    start()
  }
  return first.promise
}
