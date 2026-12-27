// The source owns one authorized Go connection. Read effects consume the
// newest pushed fact. No refresh timer or polling endpoint is needed.
import { deferred, joinSignals } from '../../runtime/operation.mjs'
import { KkwariError, readObservation } from '../../runtime/host.mjs'

const commands = new Map(
  ['cast', 'timer', 'finish', 'next', 'status', 'audit'].map((k) => ['gallery.' + k, k]),
)
const failure = (code) => ({ kind: 'failure', code })
const fact = (data) => ({ kind: 'fact', api: 1, data })
export async function openSource({
  root,
  link,
  headers = {},
  request = fetch,
  scoped = false,
  fullSnapshots = false,
  actor,
  transport,
  signal,
  decode,
  trace,
  intercept,
}) {
  if (!['ws', 'sse'].includes(transport)) throw new KkwariError('FORBIDDEN')
  const life = new AbortController()
  const ready = deferred()
  let session
  let latest, pending, receive, lost, ended, idle, socket
  const abort = () => close('CLOSED')
  function close(code = 'DISCONNECTED') {
    if (ended) return
    ended = code
    clearTimeout(idle)
    signal?.removeEventListener('abort', abort)
    life.abort()
    ready.reject(new KkwariError(code))
    pending?.reject(new KkwariError(code))
    lost?.(code)
    trace?.({ type: 'sourceEnd', actor, transport, code })
  }
  function alive() {
    clearTimeout(idle)
    if (!ended) {
      idle = setTimeout(close, 24000)
      idle.unref?.()
    }
  }
  function accept(message, eventId) {
    if (ended) return
    alive()
    if (scoped) {
      if (message?.kind === 'end') return close(message.code)
      if (
        typeof message?.session !== 'string' ||
        !message.session ||
        message.session.length > 64 ||
        (session && session !== message.session)
      )
        return close('INVALID_RESPONSE')
      session = message.session
    }
    if (message?.kind === 'frame') {
      const { data } = message
      if (
        !Number.isInteger(data?.revision) ||
        data.revision < 1 ||
        data.revision > 4294967295 ||
        (eventId !== undefined && String(data.revision) !== eventId)
      )
        return close('INVALID_RESPONSE')
      if (latest && latest.revision >= data.revision) {
        // A complete state subsumes earlier deliveries on this link. A
        // conflicting duplicate is not a retry. Only accept exact repeats
        // after canonical Rust decoding. Never apply this rule to receipts.
        if (
          !fullSnapshots ||
          (data.revision === latest.revision && JSON.stringify(data) !== JSON.stringify(latest))
        )
          return close('INVALID_RESPONSE')
        return
      }
      const opened = !latest
      latest = data
      trace?.({ type: 'source', actor, transport, opened, sequence: data.revision })
      ready.resolve()
      receive?.(data.revision)
      return
    }
    if (!pending || message?.reference !== pending.reference || !['error', 'result'].includes(message.kind))
      return close('INVALID_RESPONSE')
    pending.resolve(message)
  }
  // Bounded input even when native decoding falls behind network delivery.
  let chain = Promise.resolve(),
    queued = 0
  function packet(raw, id) {
    if (++queued > 32) return close()
    chain = chain
      .then(async () => {
        if (!ended) accept(await decode('json', raw), id)
      })
      .catch(() => close('INVALID_RESPONSE'))
      .finally(() => {
        queued--
      })
    return chain
  }
  if (signal?.aborted) throw new KkwariError('FORBIDDEN')
  signal?.addEventListener('abort', abort, { once: true })
  idle = setTimeout(close, 5000)
  idle.unref?.()
  try {
    socket = link(
      { url: root + (transport === 'ws' ? 'socket' : 'stream'), transport, headers, limit: 32768 },
      { packet, disconnect: close, alive, signal: life.signal },
    )
    await ready.promise
  } catch (e) {
    close()
    // A synchronous link constructor may throw before we awaited ready.
    // Drain the cancelled wait and propagate the actual constructor error.
    await ready.promise.catch(() => {})
    throw e
  }
  async function perform({ action, input }, cancel) {
    if (ended) return failure('TRANSPORT')
    if (action === 'gallery.read') return fact(latest)
    const kind = commands.get(action)
    if (!kind || actor === 'wall') return failure('FORBIDDEN')
    const bytes = JSON.stringify({ kind, ...input })
    trace?.({ type: 'request', actor, transport, action })
    let reply
    const { signal: combined, dispose } = joinSignals(life.signal, cancel, AbortSignal.timeout(4000))
    try {
      if (socket) {
        if (pending) throw new KkwariError('BUSY')
        const call = deferred()
        pending = { ...call, reference: input.reference }
        // A timed-out reply may arrive after the next status request. Drop the
        // socket instead of pairing an ambiguous reply by arrival order.
        const timeout = () => close()
        try {
          combined.throwIfAborted()
          combined.addEventListener('abort', timeout, { once: true })
          socket(bytes)
          reply = await call.promise
        } finally {
          combined.removeEventListener('abort', timeout)
          pending = undefined
        }
      } else {
        const res = await request(root + 'command', {
          method: 'POST',
          headers: {
            ...headers,
            'content-type': 'application/json',
            ...(scoped ? { 'x-relay-source': session } : {}),
          },
          referrerPolicy: 'same-origin',
          body: bytes,
          signal: combined,
          redirect: 'error',
        })
        const raw = await readObservation(res)
        if (!res.ok) return failure([401, 403].includes(res.status) ? 'FORBIDDEN' : 'TRANSPORT')
        reply = await decode('json', raw)
      }
    } finally {
      dispose()
    }
    if (reply?.reference !== input.reference || (scoped && reply?.session !== session))
      return failure('INVALID_RESPONSE')
    if (reply.kind === 'error') return failure(reply.code)
    if (reply.kind !== 'result') return failure('INVALID_RESPONSE')
    if (intercept) await intercept({ action, actor, transport, sequence: reply.data?.revision })
    trace?.({ type: 'reply', actor, transport, action, sequence: reply.data?.revision })
    return fact(reply.data)
  }
  return {
    // Compared within the Worker only. Never expose raw frames to a renderer.
    latestFrame: () => (ended ? undefined : latest),
    perform,
    follow(hint, stop) {
      if (ended) {
        stop(ended)
        return
      }
      receive = hint
      lost = stop
      hint(latest.revision)
      return () => {
        receive = lost = undefined
        close('CLOSED')
      }
    },
    close,
    disconnect: () => close('DISCONNECTED'),
  }
}
