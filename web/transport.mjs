// Both transports stream the same frames. The browser never sends a
// settle event or a snapshot to a remote engine. The demo alone requests
// a diagnostic entry alongside the UI projection.
import manifest from '../binding.mjs'
import { KkwariError, postJSON, assertWire } from '../runtime/host.mjs'

async function stream(body, receive, signal) {
  const response = await fetch('/engine/send', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  })
  if (!response.ok) {
    const reason = await response.json()
    throw Object.assign(new KkwariError(reason.error ?? 'TRANSPORT'), { diagnostic: reason.diagnostic })
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += value
    const lines = buffer.split('\n')
    buffer = lines.pop()
    for (const line of lines) receive(JSON.parse(line))
  }
  if (buffer) throw new KkwariError('TRANSPORT')
}

export async function transport({ mode, scope, profile, observe, settings }) {
  const life = new AbortController()
  const { token } = await postJSON(
    '/lab/open',
    { mode, scope, profile, wireId: manifest.wireId },
    life.signal,
  )
  const worker =
    mode === 'wasm' ? new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' }) : null
  let pending
  const fail = (error) => {
    pending?.reject(error)
    pending = null
  }
  const receive = (data) => {
    if (!pending) return
    if (data.error) fail(Object.assign(new KkwariError(data.error), { diagnostic: data.diagnostic }))
    else if (data.done) {
      pending.resolve()
      pending = null
    } else {
      observe(data.entry)
      pending.publish(data.view)
    }
  }
  if (worker) {
    worker.onmessage = ({ data }) => receive(data)
    worker.onerror = () => fail(new KkwariError('ENGINE_UNAVAILABLE'))
  }
  return {
    send(event, publish) {
      return new Promise((resolve, reject) => {
        if (pending) return reject(new KkwariError('BUSY'))
        if (event.type === 'open') event = { ...event, wireId: manifest.wireId }
        const body = { token, event, settings: settings() }
        assertWire(body)
        pending = { resolve, reject, publish }
        if (worker) worker.postMessage(body)
        else
          stream(body, receive, life.signal)
            .then(() => {
              if (pending?.resolve === resolve) fail(new KkwariError('TRANSPORT'))
            })
            .catch((error) => {
              if (pending?.resolve === resolve) fail(error)
            })
      })
    },
    close() {
      life.abort()
      worker?.terminate()
      fail(new KkwariError('CLOSED'))
      void fetch('/lab/close', {
        method: 'POST',
        keepalive: true,
        body: JSON.stringify({ token }),
        headers: { 'content-type': 'application/json' },
      }).catch(() => {})
    },
  }
}
