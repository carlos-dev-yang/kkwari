import { attach } from './client.mjs'
import { KkwariError } from './host.mjs'

// The host already opened this instance to render the document. Attach to
// its first projection without sending a second command or reloading prices.
export async function remoteSession(boot, onTrace = () => {}) {
  const { view, token, send, close } = boot
  const life = new AbortController()
  const post = (path, body, options) =>
    fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
      redirect: 'error',
      ...options,
    })
  return attach(
    {
      async send(event, publish) {
        const response = await post(
          send,
          { token, event },
          { signal: AbortSignal.any([life.signal, AbortSignal.timeout(15000)]) },
        )
        if (!response.ok) {
          const { error, diagnostic } = await response.json()
          throw Object.assign(new KkwariError(error ?? 'TRANSPORT'), { diagnostic })
        }
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
        let buffer = '',
          complete = false
        try {
          for (;;) {
            const { value, done } = await reader.read()
            if (done) break
            buffer += value
            const lines = buffer.split('\n')
            buffer = lines.pop()
            for (const line of lines) {
              const frame = JSON.parse(line)
              if (frame.error) throw new KkwariError(frame.error)
              if (complete) throw new KkwariError('INVALID_RESPONSE')
              if (frame.done === true) {
                complete = true
                continue
              }
              publish(frame.view)
              onTrace(frame.trace)
            }
          }
          if (buffer || !complete) throw new KkwariError('TRANSPORT')
        } finally {
          reader.releaseLock()
        }
      },
      async close() {
        life.abort()
        await post(close, { token }, { keepalive: true }).catch(() => {})
      },
    },
    view,
  )
}
