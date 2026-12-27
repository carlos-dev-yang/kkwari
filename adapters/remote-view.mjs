// One connection per task. The stream carries only projected frames. A send
// completes after BOTH its acknowledgement and the corresponding view.
import { remoteChannel, viewProtocol } from '../runtime/controller.mjs'
import { KkwariError } from '../runtime/host.mjs'

async function* stream(chunks) {
  const reader = chunks.getReader()
  let text = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) throw new KkwariError('DISCONNECTED')
      text += value
      const lines = text.split('\n')
      text = lines.pop()
      if (text.length > 524288 || lines.some((line) => line.length > 524288))
        throw new KkwariError('INVALID_RESPONSE')
      for (const line of lines) {
        const packet = JSON.parse(line)
        if (packet.error) throw new KkwariError(packet.error)
        if (packet.view?.protocol !== viewProtocol || !packet.view.revision)
          throw new KkwariError('INCOMPATIBLE')
        yield packet
      }
    }
  } finally {
    reader.releaseLock()
  }
}

export async function openRemote({ signal, base = '', updates } = {}) {
  if (base !== '' && !/^\/[a-z][a-z0-9-]*$/.test(base)) throw new KkwariError('INVALID_INPUT')
  const connection = new AbortController()
  const life = signal ? AbortSignal.any([signal, connection.signal]) : connection.signal
  const post = (route, data, headers = {}, signal = life) =>
    fetch(base + '/view/' + route, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      referrerPolicy: 'same-origin',
      mode: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      body: JSON.stringify(data),
      signal,
    })
  const opening = setTimeout(() => connection.abort(), 15000)
  let packets, initial
  try {
    if (updates) packets = stream(updates(base, life))
    else {
      const res = await post('open', {})
      if (!res.ok) throw new KkwariError(res.status === 403 ? 'FORBIDDEN' : 'DISCONNECTED')
      packets = stream(res.body.pipeThrough(new TextDecoderStream('utf-8', { fatal: true })))
    }
    initial = (await packets.next()).value
    if (typeof initial.id !== 'string') throw new KkwariError('INVALID_RESPONSE')
  } catch (e) {
    connection.abort()
    throw e
  } finally {
    clearTimeout(opening)
  }
  let waiter, received
  const { controller, update, end } = remoteChannel(initial.view, async (message) => {
    const timeout = AbortSignal.timeout(15000)
    // Only terminal views can acknowledge a command. Keep the first one for
    // each revision until the HTTP response names the exact submitted result.
    // Later observations may already have replaced it on screen.
    received = new Map()
    try {
      const response = await post(
        'send',
        message,
        { 'x-relay-view': initial.id },
        AbortSignal.any([life, timeout]),
      )
      const ack = await response.json()
      if (!response.ok) throw Object.assign(new KkwariError(ack.error), { path: ack.path })
      if (typeof ack.revision !== 'string') throw new KkwariError('INVALID_RESPONSE')
      if (life.aborted || timeout.aborted) throw new KkwariError('DISCONNECTED')
      if (received.has(ack.revision)) return received.get(ack.revision)
      // Await inside try so cleanup runs only after this specific frame arrived.
      return await new Promise((resolve, reject) => {
        waiter = { revision: ack.revision, resolve, reject }
        timeout.addEventListener('abort', () => reject(new KkwariError('DISCONNECTED')), { once: true })
      })
    } catch (e) {
      // Closing or revoking a subscription aborts its outstanding HTTP calls.
      // Preserve the original terminal condition when that later abort arrives.
      const last = controller.getSnapshot()
      if (!last.revision && last.code) throw new KkwariError(last.code)
      if (
        e instanceof KkwariError &&
        !['FORBIDDEN', 'INVALID_RESPONSE', 'DISCONNECTED', 'INTERNAL_ERROR'].includes(e.code)
      )
        throw e
      const code = e.code === 'FORBIDDEN' ? 'FORBIDDEN' : 'DISCONNECTED'
      stop(code)
      throw new KkwariError(code)
    } finally {
      waiter = received = undefined
    }
  })
  function disconnected() {
    stop('CLOSED')
  }
  function stop(code) {
    signal?.removeEventListener('abort', disconnected)
    end(code)
    connection.abort()
    waiter?.reject(new KkwariError(code))
  }
  async function receive() {
    try {
      for await (const { view } of packets) {
        if (life.aborted) break
        // A new external change can overtake the HTTP acknowledgement.
        // Never roll the displayed frame back, or wait for an already seen frame.
        if (!view.busy && received && !received.has(view.revision)) {
          if (received.size >= 64) throw new KkwariError('INVALID_RESPONSE')
          received.set(view.revision, view)
        }
        update(view)
        if (!view.busy && waiter?.revision === view.revision) waiter.resolve(view)
      }
    } catch (e) {
      stop(['FORBIDDEN', 'EXPIRED'].includes(e.code) ? e.code : 'DISCONNECTED')
    }
  }
  signal?.addEventListener('abort', disconnected, { once: true })
  if (signal?.aborted) disconnected()
  else receive()
  return { controller, close: () => stop('CLOSED') }
}
