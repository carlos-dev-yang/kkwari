// HTTP and WebSocket adapters for a host or a UI-free client. This module
// has no authority to create a command or replace an engine snapshot.
import { WebSocket } from 'ws'
import { messageLimit } from '../runtime/stream.mjs'
import { KkwariError } from '../runtime/host.mjs'
import { openRealtime } from '../adapters/realtime.mjs'

// Streaming UTF-8 decoder, including CR, LF and CRLF across chunks. No
// reconnect cursor is trusted. A new connection starts with a full frame.
export async function* messages(body, alive = () => {}, limit = messageLimit) {
  let line = '',
    afterCR = false,
    id = '',
    event = '',
    parts = [],
    size = 0
  for await (const chunk of body.pipeThrough(new TextDecoderStream('utf-8', { fatal: true }))) {
    for (const part of chunk.split(/([\r\n])/)) {
      if (!part) continue
      if (part === '\n' && afterCR) {
        afterCR = false
        continue
      }
      afterCR = part === '\r'
      if (!afterCR && part !== '\n') {
        size += part.length
        if (size > limit + 256) throw new KkwariError('TOO_LARGE')
        line += part
        continue
      }
      if (++size > limit + 256) throw new KkwariError('TOO_LARGE')
      if (!line) {
        if (parts.length && (!event || event === 'message')) yield { data: parts.join('\n'), id }
        parts = []
        event = ''
        size = 0
        continue
      }
      const colon = line.indexOf(':')
      const name = colon < 0 ? line : line.slice(0, colon)
      const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '')
      if (name === 'id' && !value.includes('\0')) id = value
      if (name === 'event') event = value
      if (name === 'data') parts.push(value)
      if (colon === 0) alive()
      line = ''
    }
  }
}

export function nodeLink(
  { url, transport, headers = {}, protocol, limit = messageLimit },
  { signal, packet, disconnect, alive },
) {
  if (transport === 'ws') {
    const uri = new URL(url)
    uri.protocol = uri.protocol === 'https:' ? 'wss:' : 'ws:'
    const socket = new WebSocket(uri, protocol ?? [], {
      headers,
      perMessageDeflate: false,
      maxPayload: limit,
      handshakeTimeout: 5000,
    })
    socket.on('error', () => socket.terminate())
    socket.on('close', () => disconnect())
    socket.on('message', (b, binary) => {
      if (binary) return disconnect('INVALID_RESPONSE')
      Promise.resolve(packet(b.toString())).catch(() => disconnect('INVALID_RESPONSE'))
    })
    socket.on('ping', () => alive?.())
    signal.addEventListener('abort', () => socket.terminate(), { once: true })
    return (bytes) => {
      if (socket.readyState !== 1 || socket.bufferedAmount > 1048576) throw new KkwariError('DISCONNECTED')
      socket.send(bytes)
    }
  }
  if (transport !== 'sse') throw new KkwariError('INVALID_INPUT')
  async function receive() {
    const res = await fetch(url, {
      headers: { ...headers, accept: 'text/event-stream' },
      signal,
      redirect: 'error',
      cache: 'no-store',
    })
    if (!res.ok || res.headers.get('content-type')?.split(';')[0] !== 'text/event-stream') {
      await res.body?.cancel()
      return disconnect([401, 403].includes(res.status) ? 'FORBIDDEN' : 'DISCONNECTED')
    }
    for await (const { data, id } of messages(res.body, alive, limit)) await packet(data, id)
    disconnect()
  }
  receive().catch((e) => disconnect(e.code === 'TOO_LARGE' ? e.code : 'DISCONNECTED'))
}

export function openNodeStream({ origin, base = '', transport = 'ws', ...options }) {
  if (
    new URL(origin).origin !== origin ||
    !/^https?:/.test(origin) ||
    (base && !/^\/[a-z][a-z0-9-]*$/.test(base)) ||
    !['ws', 'sse'].includes(transport)
  )
    throw new KkwariError('INVALID_INPUT')
  const root = origin + base + '/view/'
  return openRealtime({
    ...options,
    connect: (callbacks) => {
      const ws = nodeLink(
        {
          url: root + (transport === 'ws' ? 'socket' : 'stream'),
          transport,
          headers: { origin },
          protocol: 'relay.stream.2',
        },
        callbacks,
      )
      if (ws) return ws
      return async (bytes, id) => {
        const res = await fetch(root + 'intent', {
          method: 'POST',
          headers: { origin, 'content-type': 'application/json', 'x-relay-view': id },
          body: bytes,
          signal: callbacks.signal,
          redirect: 'error',
        })
        await res.body?.cancel()
        if (res.status !== 202) throw new KkwariError(res.status === 403 ? 'FORBIDDEN' : 'DISCONNECTED')
      }
    },
  })
}
