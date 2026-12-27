// Identical receipt and reconnect semantics whether the publisher lives in
// a browser Worker or behind the host's WS/SSE origin.
import { openRealtime } from './realtime.mjs'
import { KkwariError } from '../runtime/host.mjs'
export function openWorkerStream({ entry, base, transport = 'sse', ...options }) {
  if (!['ws', 'sse'].includes(transport) || new URL(entry, location.origin).origin !== location.origin)
    throw new KkwariError('INVALID_INPUT')
  return openRealtime({
    ...options,
    connect({ packet, disconnect, signal }) {
      const worker = new Worker(entry, { type: 'module', name: 'kkwari-live' })
      signal.addEventListener('abort', () => worker.terminate(), { once: true })
      worker.onerror = worker.onmessageerror = () => disconnect('WORKER_FAILED')
      worker.onmessage = ({ data }) => {
        if (data?.error) disconnect(data.error)
        else packet(data)
      }
      worker.postMessage({ transport, base })
      return (bytes) => worker.postMessage(bytes)
    },
  })
}
