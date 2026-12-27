import { openRealtime } from './realtime.mjs'
import { KkwariError } from '../runtime/host.mjs'

// Operations use a server-selected same-origin task. No grants, backend
// credential, URL parameters or replay log pass through this adapter.
export function openStream({ base = '', transport = 'ws', ...options } = {}) {
  if ((base && !/^\/[a-z][a-z0-9-]*$/.test(base)) || !['ws', 'sse'].includes(transport))
    throw new KkwariError('INVALID_INPUT')
  const root = location.origin + base + '/view/'
  return openRealtime({
    ...options,
    connect({ signal, packet, disconnect }) {
      if (transport === 'ws') {
        const url = new URL(root + 'socket')
        url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
        const ws = new WebSocket(url, 'relay.stream.2')
        ws.onmessage = (e) => packet(e.data)
        ws.onclose = () => disconnect()
        signal.addEventListener('abort', () => ws.close(), { once: true })
        return (bytes) => {
          if (ws.readyState !== 1 || ws.bufferedAmount > 1048576) throw new KkwariError('DISCONNECTED')
          ws.send(bytes)
        }
      }
      const events = new EventSource(root + 'stream')
      // kkwari owns reconnect. Native EventSource auto-retry would preserve an
      // old transport epoch instead of obtaining a newly authorized task.
      events.onmessage = (e) => packet(e.data, e.lastEventId)
      events.onerror = () => {
        events.close()
        disconnect()
      }
      signal.addEventListener('abort', () => events.close(), { once: true })
      return async (bytes, id) => {
        const res = await fetch(root + 'intent', {
          method: 'POST',
          mode: 'same-origin',
          // On a no-referrer page, WebKit otherwise emits Origin: null for
          // this POST. Keep the server's exact-origin check for every tab.
          referrerPolicy: 'same-origin',
          redirect: 'error',
          cache: 'no-store',
          headers: { 'content-type': 'application/json', 'x-relay-view': id },
          signal,
          body: bytes,
        })
        await res.body?.cancel()
        if (res.status !== 202) throw new KkwariError(res.status === 403 ? 'FORBIDDEN' : 'DISCONNECTED')
      }
    },
  })
}
