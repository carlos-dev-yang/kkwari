import { openRemote } from './remote-view.mjs'

// Do not use a streaming fetch by default in a browser. Some clients
// buffer the end of a short frame until the next write or response EOF.
export function openBrowserView({ signal, base } = {}) {
  return openRemote({ base, signal, updates: viewEvents })
}

// Read-only same-origin subscription. Command POSTs, error handling and
// acknowledgement ordering are shared with the NDJSON HTTP adapter.
export function viewEvents(base, signal) {
  const url = new URL(base + '/view/events', location.origin)
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  let socket
  return new ReadableStream(
    {
      start(stream) {
        signal.throwIfAborted()
        socket = new WebSocket(url)
        const close = () => socket.close()
        signal.addEventListener('abort', close, { once: true })
        socket.onmessage = (event) => {
          if (socket.readyState !== WebSocket.OPEN) return
          if (typeof event.data !== 'string' || stream.desiredSize <= 0) return close()
          stream.enqueue(event.data)
        }
        socket.onclose = () => {
          signal.removeEventListener('abort', close)
          stream.close()
        }
      },
    },
    { highWaterMark: 32 },
  )
}
