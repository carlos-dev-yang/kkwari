// The browser can hold many simultaneous subscriptions without filling
// the per-origin HTTP/1 connection pool needed for assets and POSTs.
import { WebSocketServer, WebSocket } from 'ws'

import { intentLimit } from '../runtime/stream.mjs'
function framesFor(ws, duplex) {
  const terminate = () => ws.terminate()
  ws.on('error', terminate)
  let receive
  ws.on('message', (bytes, binary) => {
    if (binary || !duplex || !receive) return terminate()
    receive(bytes)
  })
  let alive = true
  ws.on('pong', () => {
    alive = true
  })
  const pulse = setInterval(() => {
    if (!alive) return terminate()
    if (ws.readyState !== WebSocket.OPEN) return
    alive = false
    ws.ping()
  }, 12000).unref()
  ws.once('close', () => clearInterval(pulse))
  const ready = () => ws.readyState === WebSocket.OPEN && ws.bufferedAmount <= 1024 * 1024
  return {
    onIntent: (fn) => {
      receive = fn
    },
    onClose: (drop) => ws.once('close', drop),
    ready,
    start: () => {},
    write: (line) => ws.send(line),
    end(code) {
      if (!ready()) return terminate()
      if (code) ws.send(JSON.stringify({ error: code }) + '\n')
      ws.close(1000)
      const grace = setTimeout(terminate, 1000).unref()
      ws.once('close', () => clearTimeout(grace))
    },
  }
}

// Match only explicitly mounted paths. In particular, a missing path is
// never treated as the unnamed root binding.
export function subscriptions(host, routes, getOrigin, duplex = new Map()) {
  const updates = new WebSocketServer({
    noServer: true,
    clientTracking: false,
    perMessageDeflate: false,
    maxPayload: 1024,
  })
  const sockets = new WebSocketServer({
    noServer: true,
    clientTracking: false,
    perMessageDeflate: false,
    maxPayload: intentLimit,
  })
  host.on('upgrade', (req, socket, head) => {
    const origin = getOrigin()
    const modern = duplex.has(req.url)
    const bridge = modern ? duplex.get(req.url) : routes.get(req.url)
    if (
      !origin ||
      req.method !== 'GET' ||
      req.headers.host !== new URL(origin).host ||
      req.headers.origin !== origin ||
      !bridge ||
      (modern
        ? req.headers['sec-websocket-protocol'] !== (bridge.protocol ?? 'relay.stream.2')
        : req.headers['sec-websocket-protocol']) ||
      req.headers['transfer-encoding'] ||
      req.headers['content-length']
    ) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      return
    }
    const acceptor = modern ? sockets : updates
    acceptor.handleUpgrade(req, socket, head, (ws) => {
      bridge.subscribe(req, framesFor(ws, modern), origin, modern).catch(() => ws.terminate())
    })
  })
  host.once('close', () => {
    updates.close()
    sockets.close()
  })
}
