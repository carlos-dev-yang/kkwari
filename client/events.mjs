// Browser network boundary. None of these handles belong to a component.
import { deferred } from '../runtime/operation.mjs'
import { KkwariError } from '../runtime/host.mjs'

export function link({ url, transport, limit = 120 * 1024 }, { signal, packet, disconnect, alive }) {
  const socket = transport === 'ws'
  const dest = new URL(url, location.origin)
  if (dest.origin !== location.origin || !['ws', 'sse'].includes(transport)) throw new KkwariError('FORBIDDEN')
  if (socket) dest.protocol = dest.protocol === 'https:' ? 'wss:' : 'ws:'
  const source = socket ? new WebSocket(dest) : new EventSource(dest)
  function close() {
    source.onclose = source.onerror = source.onmessage = null
    source.close()
  }
  if (signal.aborted) {
    close()
    throw new KkwariError('CLOSED')
  }
  signal.addEventListener('abort', close, { once: true })
  const down = (code) => {
    close()
    disconnect(code)
  }
  if (socket) source.onclose = () => down('DISCONNECTED')
  source.onerror = () => down('DISCONNECTED')
  source.onmessage = (e) => {
    if (signal.aborted) return
    if (e.data === ':alive') return alive()
    if (typeof e.data !== 'string' || e.data.length > limit) return down('INVALID_RESPONSE')
    packet(e.data, socket ? undefined : e.lastEventId)
  }
  if (socket)
    return (raw) => {
      if (source.readyState !== WebSocket.OPEN || source.bufferedAmount > 1024 * 1024)
        throw new KkwariError('DISCONNECTED')
      source.send(raw)
    }
}

// Replace a failed data connection, never a command. The current engine
// remains usable for local operations. Each new link starts with complete
// watermarks or a full set of samples. Ignore callbacks from old links.
export function followData({
  name,
  transport,
  query = '',
  onData,
  onState,
  authorize,
  stop,
  connect = link,
  delay = 180,
  idle = 24000,
}) {
  const url = '/v1/' + name + '/' + (transport === 'ws' ? 'socket' : 'stream') + query
  let current,
    timer,
    watchdog,
    failures = 0,
    closed = false
  function abort() {
    clearTimeout(watchdog)
    clearTimeout(timer)
    const previous = current
    current = undefined
    previous?.abort()
  }
  function close() {
    closed = true
    abort()
  }
  const fatal = (code) => {
    close()
    stop(code)
  }
  function begin() {
    if (closed) return
    const life = new AbortController()
    current = life
    let seen = false
    function drop(code) {
      if (closed || life !== current) return
      abort()
      if (code === 'FORBIDDEN' || code === 'INVALID_RESPONSE') return fatal(code)
      const wait = Math.min(delay * 2 ** Math.min(6, failures++), 5000)
      onState('retry')
      timer = setTimeout(begin, wait)
    }
    function arm() {
      clearTimeout(watchdog)
      watchdog = setTimeout(() => drop('TIMEOUT'), idle)
    }
    function receive(raw) {
      if (closed || life !== current) return
      try {
        // A heartbeat proves liveness only after the first usable data.
        if (raw === undefined) {
          if (seen) arm()
          return
        }
        if (onData(raw) === false) return
        if (closed || life !== current) return
        arm()
        if (!seen) {
          onState('live')
          seen = true
        }
        failures = 0
      } catch {
        drop('INVALID_RESPONSE')
      }
    }
    async function start() {
      arm()
      try {
        if (failures) await authorize(life.signal)
        if (current !== life || closed) return
        connect(
          { url, transport },
          { signal: life.signal, packet: receive, alive: () => receive(), disconnect: drop },
        )
      } catch (e) {
        drop(e.code)
      }
    }
    start()
  }
  begin()
  return close
}

// A tab shares the compact notification channel. A pulse task has its
// own sample stream, so changing its window never restarts a cart or feed.
export function changes(options) {
  const listeners = new Set()
  let close, previous
  let interrupted = false
  function notify(raw) {
    const notice = listeners.values().next().value.decode('changes', raw)
    if (
      Object.keys(notice).length !== 2 ||
      !Object.hasOwn(notice, 'market') ||
      !Object.hasOwn(notice, 'social')
    )
      throw new KkwariError('INVALID_RESPONSE')
    // The cursors are independent. A newer cart must not be lost just
    // because the same packet contains an older feed (or vice versa).
    let ready = true
    for (const item of listeners) {
      const { name, hint } = item
      if (!previous || notice[name] > previous[name]) hint(notice[name])
      if (item.blocked) {
        if (previous && notice[name] < previous[name]) ready = false
        else {
          item.blocked = false
          item.online?.(true)
        }
      }
    }
    if (!previous) previous = notice
    else for (const key of Object.keys(notice)) previous[key] = Math.max(notice[key], previous[key])
    return ready
  }
  return function subscribe(name, decode, hint, stop, online) {
    const item = { name, decode, hint, stop, online, blocked: interrupted }
    listeners.add(item)
    if (!close)
      close = followData({
        ...options,
        name: 'changes',
        onData: notify,
        onState(status) {
          interrupted = status === 'retry'
          if (interrupted)
            for (const item of listeners) {
              if (item.blocked) continue
              item.blocked = true
              item.online?.(false)
            }
          options.onState(status)
        },
        stop: (code) => {
          for (const item of [...listeners]) item.stop(code)
        },
      })
    if (interrupted) online?.(false)
    if (previous) hint(previous[name])
    return () => {
      listeners.delete(item)
      if (!listeners.size) {
        close?.()
        close = previous = undefined
        interrupted = false
      }
    }
  }
}

export function chart({ decode, ...options }) {
  let period,
    unlisten,
    ready,
    latest,
    hint,
    stop,
    closed = false
  const close = () => {
    closed = true
    unlisten?.()
    ready?.resolve(undefined)
    latest = undefined
  }
  function select(minutes) {
    unlisten?.()
    period = minutes
    latest = undefined
    ready = deferred()
    unlisten = followData({
      ...options,
      name: 'live',
      query: '?minutes=' + minutes,
      stop,
      onData(raw) {
        // Validate the cursor before coalescing. Rust validates the full sample
        // set as the response to the requested read before it becomes a view.
        const data = decode('samples', raw)
        if (latest && (data.revision < latest.revision || data.asOf < latest.asOf)) return false
        if (latest && data.revision === latest.revision && data.asOf === latest.asOf) return
        const changed = !!latest
        latest = data
        ready.resolve(true)
        hint(data.revision, changed)
      },
    })
  }
  return {
    follow(next, lost) {
      hint = next
      stop = lost
      return close
    },
    async perform({ input: { minutes } }, signal) {
      if (closed) return { kind: 'failure', code: 'TRANSPORT' }
      if (minutes !== period) select(minutes)
      if (!latest) {
        let clear
        const wait = new Promise((done) => {
          const timer = setTimeout(done, 4800)
          const cancel = () => done()
          signal.addEventListener('abort', cancel, { once: true })
          clear = () => {
            clearTimeout(timer)
            signal.removeEventListener('abort', cancel)
          }
        })
        try {
          await Promise.race([ready.promise, wait])
        } finally {
          clear()
        }
      }
      return latest ? { kind: 'fact', api: 1, data: latest } : { kind: 'failure', code: 'TRANSPORT' }
    },
    close,
  }
}
