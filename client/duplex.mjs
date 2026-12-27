// One logical task can outlive several authorized WebSocket or SSE links.
// Never forward a write to the next link. Only a Rust-issued receipt query
// may wait for it. Each link owns its own pending command and abort signal.
import { deferred, joinSignals } from '../runtime/operation.mjs'
import { KkwariError, pause } from '../runtime/host.mjs'
import { openSource } from '../examples/gallery/source.mjs'

const failure = (code) => ({ kind: 'failure', code })
const transient = (code) => ['TRANSPORT', 'TIMEOUT', 'DISCONNECTED', 'UNAVAILABLE'].includes(code)
export async function duplex({
  authorize,
  onState,
  signal,
  recoveries,
  acquire = openSource,
  idle = () => true,
  accepted = () => true,
  transport,
  ...configuration
}) {
  let closed = false,
    timer,
    failures = 0,
    current,
    notify,
    finish,
    availability
  let next = deferred()
  const life = new AbortController()
  const { signal: connected, dispose } = joinSignals(signal, life.signal)
  let changing = false
  const dial = (mode = transport) =>
    acquire({ ...configuration, transport: mode, fullSnapshots: true, signal: connected })
  function close() {
    if (closed) return
    closed = true
    clearTimeout(timer)
    life.abort()
    dispose()
    current?.off?.()
    current = undefined
    next.resolve()
  }
  function fatal(code) {
    close()
    finish?.(code)
  }
  function retry(code) {
    if (closed) return
    if (!transient(code)) return fatal(code)
    const delay = Math.min(5000, 180 * 2 ** Math.min(6, failures++))
    timer = setTimeout(reconnect, delay)
  }
  async function reconnect() {
    try {
      await authorize(connected)
      if (closed) return
      const source = await dial()
      if (closed) return source.close()
      attach(source, true)
    } catch (e) {
      retry(e?.code === 'FORBIDDEN' || e?.code === 'INVALID_RESPONSE' ? e.code : 'DISCONNECTED')
    }
  }
  function attach(source, restored) {
    const connection = { source }
    current = connection
    let first = true
    connection.off = source.follow(
      (seq) => {
        if (current !== connection || closed) return
        notify(seq)
        if (first) {
          first = false
          failures = 0
          if (restored) {
            next.resolve(connection)
            availability(true)
          }
          onState('live', transport)
        }
      },
      (code) => {
        if (current !== connection || closed) return
        current = undefined
        next = deferred()
        if (connected.aborted) return
        if (code !== 'DISCONNECTED' && code !== 'TIMEOUT' && code !== 'UNAVAILABLE') return fatal(code)
        availability(false)
        onState('retry', transport)
        retry(code)
      },
    )
  }
  // Only transplant at an identical full frame. A different version must
  // enter as an observation on the current link, with normal Rust checks.
  async function switchTransport(mode) {
    if (!['ws', 'sse'].includes(mode)) throw new KkwariError('INVALID_INPUT')
    if (closed || !current) throw new KkwariError('DISCONNECTED')
    if (changing || !idle()) throw new KkwariError('BUSY')
    if (mode === transport) return
    const previous = current
    let candidate
    function stillIdle() {
      if (closed || previous !== current) throw new KkwariError('DISCONNECTED')
      if (!idle()) throw new KkwariError('BUSY')
    }
    changing = true
    try {
      await authorize(connected)
      stillIdle()
      candidate = await dial(mode)
      stillIdle()
      const old = previous.source.latestFrame(),
        next = candidate.latestFrame()
      if (!old || !next || next.revision !== old.revision || !accepted(old.revision))
        throw new KkwariError('STALE_VIEW')
      if (JSON.stringify(next) !== JSON.stringify(old)) throw new KkwariError('INVALID_RESPONSE')
      transport = mode
      previous.off()
      attach(candidate, false)
      candidate = undefined
    } catch (e) {
      if (e?.code === 'FORBIDDEN') fatal('FORBIDDEN')
      throw e
    } finally {
      candidate?.close()
      changing = false
    }
  }
  // follow() cannot reconnect until it has a first snapshot. Retry the
  // handshake once within the port's startup deadline, without opening a
  // second task or submitting any request on behalf of the observer.
  const first = await dial().catch(async (e) => {
    if (connected.aborted || !transient(e?.code)) throw e
    onState('retry', transport)
    await pause(180, connected)
    await authorize(connected)
    connected.throwIfAborted()
    return dial()
  }).catch((e) => {
    close()
    throw e
  })
  return {
    switchTransport,
    follow(hint, end, setOnline) {
      notify = hint
      finish = end
      availability = setOnline
      attach(first, false)
      return close
    },
    async perform(effect, cancel) {
      let connection = current
      const check = recoveries.includes(effect.action)
      if (!connection && !closed && check) {
        // The engine requested a read-only lookup for an interrupted write.
        const waitForLink = joinSignals(cancel, connected, AbortSignal.timeout(4200))
        const until = waitForLink.signal
        try {
          if (!until.aborted) {
            let cancelWait
            const wait = new Promise((resolve) => {
              cancelWait = () => resolve()
              until.addEventListener('abort', cancelWait, { once: true })
            })
            connection = await Promise.race([next.promise, wait])
            until.removeEventListener('abort', cancelWait)
          }
        } finally {
          waitForLink.dispose()
        }
      }
      if (!connection || connection !== current || closed) return failure('TRANSPORT')
      const result = await connection.source.perform(effect, cancel)
      if (closed || connection !== current) return failure('TRANSPORT')
      if (result.code === 'FORBIDDEN') fatal('FORBIDDEN')
      return result
    },
    close,
  }
}
