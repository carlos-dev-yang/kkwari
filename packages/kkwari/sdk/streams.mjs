// Worker-only host transports. A link has one generation of outstanding calls.
// Changing it never moves a command or a callback onto the replacement socket.
import { assertWire, KkwariError } from './runtime/host.mjs'
import { deferred, joinSignals } from './runtime/operation.mjs'

const encoder = new TextEncoder()
const limit = 128 * 1024 - 5 // leave space for the Rust "json\n" decoder prefix
const deadline = 5000
const idle = 15000
const denied = (code) => code === 'FORBIDDEN' || code === 'EXPIRED'
const lost = () => ({ kind: 'failure', code: 'TRANSPORT' })
const valid = (ok) => {
  if (!ok) throw new KkwariError('INVALID_RESPONSE')
}
function exact(value, keys) {
  valid(
    value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key)),
  )
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const revision = (n) => Number.isInteger(n) && n > 0 && n <= 4294967295

function route(path, socket) {
  if (typeof path !== 'string' || path.length > 256 || !/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+$/.test(path))
    throw new KkwariError('INVALID_INPUT')
  const url = new URL(path, location.origin)
  if (url.origin !== location.origin || !['https:', 'http:'].includes(url.protocol))
    throw new KkwariError('INVALID_INPUT')
  if (socket) url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  return url.href
}

// Normalize only SSE delimiters and the optional first BOM. Limit an entire
// event, including comments and unfinished lines, regardless of chunk size.
// No JSON parsing or number/string coercion may precede the Rust decoder.
function eventParser(receive) {
  const buffer = new Uint8Array(limit)
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  let length = 0, cr = false, first = true
  function dispatch() {
    const raw = decoder.decode(buffer.subarray(0, length))
    const lines = (first ? raw.replace(/^\uFEFF/, '') : raw).split('\n')
    first = false
    length = 0
    const data = []
    for (const line of lines) {
      if (!line || line.startsWith(':')) continue
      if (line === 'data') data.push('')
      else if (line.startsWith('data:')) data.push(line.slice(line[5] === ' ' ? 6 : 5))
      else valid(false)
    }
    if (data.length) receive(encoder.encode(data.join('\n')))
  }
  return (bytes) => {
    for (const byte of bytes) {
      const skip = cr && byte === 10
      cr = byte === 13
      if (skip) continue
      const next = cr ? 10 : byte
      if (next === 10 && (!length || buffer[length - 1] === 10)) {
        dispatch()
      } else {
        valid(length < limit)
        buffer[length++] = next
      }
    }
  }
}

async function events(url, id, signal, receive) {
  const response = await fetch(url, {
    mode: 'same-origin',
    credentials: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
    headers: { accept: 'text/event-stream', 'X-Kkwari-Session': id },
    signal,
  })
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (signal.aborted || response.status !== 200 || type !== 'text/event-stream' || !response.body) {
    response.body?.cancel().catch(() => {})
    if (response.status === 401 || response.status === 403) throw new KkwariError('FORBIDDEN')
    throw new KkwariError(response.status >= 500 ? 'TRANSPORT' : 'INVALID_RESPONSE')
  }
  const reader = response.body.getReader()
  const cancel = () => reader.cancel().catch(() => {})
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const parse = eventParser(receive)
    while (!signal.aborted) {
      const { done, value } = await reader.read()
      if (done || signal.aborted) return
      try {
        parse(value)
      } catch {
        throw new KkwariError('INVALID_RESPONSE')
      }
    }
  } finally {
    signal.removeEventListener('abort', cancel)
    if (!signal.aborted) cancel()
    reader.releaseLock()
  }
}

// The Worker supplies the compiled manifest, validated session and recovery
// action allowlist. No route, grant or user identity comes from an effect.
export function openStreams({ host, identity, signal, decode, authorize, stop, request, recoveries = [] }) {
  const channels = new Map(), feeds = new Map()
  let opening, startup, ended
  for (const [module, routeSpec] of Object.entries(host.modules)) {
    const { follow, via } = routeSpec
    if (follow === undefined) continue
    if (follow !== 'ws' && follow !== 'sse') throw new KkwariError('INVALID_INPUT')
    if (!channels.has(follow)) {
      const socket = follow === 'ws'
      const url = route(socket ? host.socket : host.events, socket)
      channels.set(follow, { socket, url, modules: [], failures: 0 })
    }
    const channel = channels.get(follow)
    channel.modules.push(module)
    feeds.set(module, { channel, via, latest: 0, live: false, listeners: new Set() })
  }

  function release(channel) {
    clearTimeout(channel.retry)
    const link = channel.link
    if (!link) return
    channel.link = undefined
    clearTimeout(link.timer)
    link.life.abort()
    if (link.ws) {
      link.ws.onopen = link.ws.onmessage = link.ws.onerror = link.ws.onclose = null
      link.ws.close()
    }
    for (const finish of link.pending.values()) finish(lost())
  }

  function close(code, fatal = true) {
    if (ended) return
    ended = code
    signal.removeEventListener('abort', abort)
    clearTimeout(startup)
    for (const channel of channels.values()) release(channel)
    opening?.reject(new KkwariError(code))
    if (fatal) stop(code)
    for (const feed of feeds.values()) {
      for (const listener of feed.listeners) listener.end(code)
      feed.listeners.clear()
    }
  }
  const abort = () => close(denied(signal.reason) ? signal.reason : 'CLOSED', false)
  if (signal.aborted) abort()
  else signal.addEventListener('abort', abort, { once: true })

  function follow(module, hint, end, online) {
    const feed = feeds.get(module)
    if (!feed) throw new KkwariError('INVALID_INPUT')
    if (ended) {
      end(ended)
      return () => {}
    }
    const listener = { hint, end, online }
    feed.listeners.add(listener)
    if (feed.latest) {
      if (!feed.live) online(false)
      if (!ended) hint(feed.latest)
      if (feed.live && !ended) online(true)
    }
    return () => feed.listeners.delete(listener)
  }

  function advance(module, number) {
    const feed = feeds.get(module)
    if (feed.latest > number || (feed.live && feed.latest === number)) return
    const attaching = !feed.live
    feed.latest = number
    feed.live = true
    for (const listener of [...feed.listeners]) {
      if (!feed.live || feed.latest !== number || ended) break
      if (!feed.listeners.has(listener)) continue
      listener.hint(number)
      if (attaching && feed.live && feed.listeners.has(listener) && !ended) listener.online(true)
    }
  }

  function connect(channel) {
    const { socket, url, modules } = channel
    const link = { life: new AbortController(), pending: new Map(), ready: false, drop }
    channel.link = link
    const current = () => !ended && channel.link === link
    function drop(code) {
      if (!current()) return
      if (denied(code) || code === 'INVALID_RESPONSE') return close(code)
      release(channel)
      const delay = Math.min(deadline, 180 * 2 ** Math.min(5, channel.failures++))
      channel.retry = setTimeout(() => connect(channel), delay)
      // A callback can subscribe to a sibling immediately. Retire the whole
      // link before notifying anyone, and notify only existing listeners.
      const offline = []
      for (const module of modules) {
        const feed = feeds.get(module)
        if (!feed.live) continue
        feed.live = false
        for (const listener of feed.listeners) offline.push([feed, listener])
      }
      for (const [feed, listener] of offline) {
        if (feed.listeners.has(listener)) listener.online(false)
      }
    }
    function arm(ms) {
      clearTimeout(link.timer)
      link.timer = setTimeout(() => drop('TIMEOUT'), ms)
    }
    function receive(bytes) {
      if (!current()) return
      valid(bytes.byteLength <= limit)
      const frame = decode(bytes)
      if (frame?.type === 'end') {
        exact(frame, ['type', 'code'])
        valid(denied(frame.code))
        return close(frame.code)
      }
      if (!link.ready) {
        exact(frame, ['type', 'revisions'])
        valid(frame.type === 'ready')
        exact(frame.revisions, modules)
        valid(modules.every((name) => revision(frame.revisions[name])))
        link.ready = true
        for (const name of modules) {
          if (!current()) return
          advance(name, frame.revisions[name])
        }
      } else if (frame?.type === 'change') {
        exact(frame, ['type', 'module', 'revision'])
        valid(modules.includes(frame.module) && revision(frame.revision))
        advance(frame.module, frame.revision)
      } else if (socket && frame?.type === 'response') {
        exact(frame, ['type', 'id', 'response'])
        valid(typeof frame.id === 'string' && uuid.test(frame.id))
        const { response } = frame
        if (response?.kind === 'failure' && denied(response.code)) return close(response.code)
        const finish = link.pending.get(frame.id)
        if (!finish) return // cancelled, timed out, or already settled
        finish(response)
      } else {
        exact(frame, ['type'])
        valid(frame.type === 'ping')
      }
      // A restored link may still be behind our last watermark. Never restore
      // stale modules or let heartbeats keep such a handshake alive forever.
      if (!current() || !modules.every((name) => feeds.get(name).live)) return
      if (frame.type !== 'ready') channel.failures = 0
      arm(idle)
      if (startup !== undefined && [...feeds.values()].every((feed) => feed.live)) {
        clearTimeout(startup)
        startup = undefined
        opening.resolve()
      }
    }
    function openSocket() {
      const ws = new WebSocket(url)
      link.ws = ws
      ws.onopen = () => {
        if (!current()) return
        try {
          ws.send(JSON.stringify({ type: 'hello', id: identity.id }))
          link.hello = true
        } catch {
          drop('TRANSPORT')
        }
      }
      ws.onmessage = ({ data }) => {
        if (!current()) return
        try {
          valid(link.hello && typeof data === 'string' && data.length <= limit && data.isWellFormed())
          receive(encoder.encode(data))
        } catch {
          drop('INVALID_RESPONSE')
        }
      }
      ws.onerror = () => drop('TRANSPORT')
      ws.onclose = ({ code }) => drop(code === 4401 || code === 4403 ? 'FORBIDDEN' : 'TRANSPORT')
    }
    async function begin() {
      if (channel.failures) await authorize()
      if (!current()) return
      if (socket) openSocket()
      else {
        await events(url, identity.id, link.life.signal, receive)
        drop('TRANSPORT')
      }
    }
    arm(deadline)
    begin().catch((error) => drop(error?.code))
  }

  function start() {
    if (ended) return Promise.reject(new KkwariError(ended))
    if (!opening) {
      opening = deferred()
      if (!channels.size) opening.resolve()
      else {
        startup = setTimeout(() => close('TIMEOUT'), deadline)
        for (const channel of channels.values()) connect(channel)
      }
    }
    return opening.promise
  }

  async function fallback(effect, cancel) {
    const timeout = new AbortController()
    const timer = setTimeout(() => timeout.abort(), deadline)
    const joined = joinSignals(cancel, signal, timeout.signal)
    const interrupted = deferred()
    joined.signal.addEventListener('abort', interrupted.resolve, { once: true })
    try {
      let value = await Promise.race([request(effect, joined.signal), interrupted.promise])
      if (joined.signal.aborted || ended) return lost()
      if (value instanceof Uint8Array) {
        try {
          value = decode(value)
        } catch {
          return { kind: 'failure', code: 'INVALID_RESPONSE' }
        }
      }
      if (value?.kind !== 'failure' || !denied(value.code)) return value
      close(value.code)
    } catch (error) {
      if (denied(error?.code)) close(error.code)
    } finally {
      clearTimeout(timer)
      joined.signal.removeEventListener('abort', interrupted.resolve)
      joined.dispose()
    }
    return lost()
  }

  // The command namespace need not match the module owning the Rust engine.
  async function perform(effect, cancel, module) {
    const feed = feeds.get(module)
    if (ended || !opening || cancel.aborted || !feed?.channel.socket || feed.via !== 'ws') return lost()
    const link = feed.channel.link
    if (!feed.live || !link?.ready || link.ws.readyState !== WebSocket.OPEN) {
      // Only a separate Rust-issued recovery read may use the HTTP endpoint.
      return recoveries.includes(effect.action) ? fallback(effect, cancel) : lost()
    }
    if (link.ws.bufferedAmount > 1024 * 1024) return lost()
    const { action, input } = effect
    assertWire({ action, input })
    const id = crypto.randomUUID()
    const raw = JSON.stringify({ type: 'request', id, action, input })
    if (encoder.encode(raw).length > limit || link.pending.has(id)) return lost()
    return new Promise((resolve) => {
      function finish(value) {
        if (!link.pending.delete(id)) return
        clearTimeout(timer)
        cancel.removeEventListener('abort', abortCall)
        resolve(value)
      }
      const abortCall = () => finish(lost())
      const timer = setTimeout(abortCall, deadline)
      cancel.addEventListener('abort', abortCall, { once: true })
      link.pending.set(id, finish)
      try {
        link.ws.send(raw)
      } catch {
        link.drop('TRANSPORT')
      }
    })
  }

  return { start, follow, perform }
}
