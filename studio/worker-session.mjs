import { connect } from '../runtime/client.mjs'
import { KkwariError } from '../runtime/host.mjs'

export async function workerSession(boot, onTrace) {
  const { token, outputSchema } = boot
  const worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module', name: 'kkwari-press' })
  let pending, stopped
  const fail = (error) => {
    pending?.reject(error)
    pending = null
  }
  const stop = (code) => {
    stopped ??= new KkwariError(code)
    worker.terminate()
    fail(stopped)
  }
  worker.onerror = worker.onmessageerror = () => stop('ENGINE_UNAVAILABLE')
  worker.onmessage = ({ data }) => {
    if (!pending) return
    if (data.error) return fail(Object.assign(new KkwariError(data.error), { diagnostic: data.diagnostic }))
    if (data.done) {
      pending.resolve()
      pending = null
    } else {
      pending.publish(data.view)
      onTrace(data.trace)
    }
  }
  const session = await connect(
    {
      send(event, publish) {
        return new Promise((resolve, reject) => {
          if (stopped) return reject(stopped)
          if (pending) return reject(new KkwariError('BUSY'))
          pending = { publish, resolve, reject }
          worker.postMessage({ event, init: event.type === 'open' ? { token, outputSchema } : undefined })
        })
      },
      async close() {
        stop('CLOSED')
        await fetch(boot.close, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ token }),
          keepalive: true,
        }).catch(() => {})
      },
    },
    boot,
  )
  try {
    await session.dispatch(boot.start.action, boot.start.input)
    return session
  } catch (error) {
    await session.close()
    throw error
  }
}
