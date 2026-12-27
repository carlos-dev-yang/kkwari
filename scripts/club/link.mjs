// Optional test-only link. The direct UI tests never start this process.
// Forward the real Go responses, hold or discard a named acknowledgement,
// and count actual messages from the Worker, including WebSocket frames.
import { once } from 'node:events'
import { createServer, request } from 'node:http'
import { readFileSync } from 'node:fs'
import { WebSocket, WebSocketServer } from 'ws'
import assert from 'node:assert/strict'

const path = '/api/'
const logout = '/api/logout'
export const publicFiles = readFileSync(new URL('./public-files.txt', import.meta.url), 'utf8').trim().split(/\s+/)
const assets = new Set(['/', ...publicFiles.map(file => file.replace(/^(?:web|dist)/, ''))])

export async function controlledLink(origin) {
  const upstream = new URL(origin)
  assert.equal(upstream.hostname, '127.0.0.1')
  const log = []
  const received = new Map()
  const sockets = new Set()
  const connections = { ws: new Set(), sse: new Set() }
  const gates = new Map()
  const lostReads = new Map()
  let loseReads = false
  let url,
    blocked = false
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false })
  const server = createServer((req, res) => {
    forward(req, res).catch(() => res.destroy())
  })
  function valid(req) {
    return req.headers.host === new URL(url).host && (!req.headers.origin || req.headers.origin === url)
  }
  server.on('connection', (s) => {
    sockets.add(s)
    s.on('close', () => sockets.delete(s))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  url = 'http://127.0.0.1:' + server.address().port

  // Pause a response after storage, or explicitly hold a request at
  // the outbound barrier to make conflicting submissions simultaneous.
  const releases = new Set()
  function hold(action) {
    assert(!gates.has(action), 'one interception per action')
    const landed = Promise.withResolvers()
    const released = Promise.withResolvers()
    const finish = (drop = false) => {
      releases.delete(finish)
      released.resolve(drop)
    }
    releases.add(finish)
    gates.set(action, {
      capture(status) {
        gates.delete(action)
        landed.resolve(status)
        return released.promise
      },
    })
    return {
      reached: () =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(Error('No response to ' + action)), 8000)
          landed.promise.then((value) => {
            clearTimeout(timer)
            resolve(value)
          })
        }),
      pass: () => finish(),
      drop: () => finish(true),
      truncate: () => finish('truncate'),
    }
  }
  async function forward(req, res) {
    if (!valid(req)) return res.writeHead(403).end()
    // A minimal, non-rendering second client for zero-subscriber tests.
    if (req.url === '/probe')
      return res
        .writeHead(200, { 'content-type': 'text/html' })
        .end('<!doctype html><title>Installed controller probe</title>')
    if (!req.url.startsWith(path) && !assets.has(req.url)) return res.writeHead(404).end()
    const bytes = []
    for await (const b of req) bytes.push(b)
    const body = Buffer.concat(bytes)
    const effect = req.url === '/api/effects' ? JSON.parse(body) : null
    const headers = { ...req.headers, host: upstream.host }
    if (headers.origin) headers.origin = origin
    delete headers.connection
    if (req.url.startsWith(path)) {
      log.push({ via: 'http', action: effect?.action ?? req.url, reference: effect?.input.reference })
      if (blocked) return res.destroy()
      if (effect && (await gates.get('out:' + effect.action)?.capture('ready'))) return res.destroy()
    }
    const call = request(
      { hostname: upstream.hostname, port: upstream.port, path: req.url, method: req.method, headers },
      (response) => {
        response.on('error', () => res.destroy())
        if (
          loseReads &&
          response.statusCode === 200 &&
          ['market.read', 'pulse.tick'].includes(effect?.action)
        ) {
          response.resume()
          lostReads.set(effect.action, (lostReads.get(effect.action) ?? 0) + 1)
          return res.destroy()
        }
        const gate = effect ? gates.get(effect.action) : req.url === logout && gates.get(logout)
        if (!gate) {
          if (req.url === '/api/events' && response.statusCode === 200) {
            connections.sse.add(res)
            res.once('close', () => connections.sse.delete(res))
            // Go's notification envelope is ASCII. Forward the original
            // bytes unmodified, recording only when a complete event arrives.
            let pending = ''
            response.on('data', (chunk) => {
              pending += chunk.toString('ascii')
              let split
              while ((split = pending.indexOf('\n\n')) !== -1) {
                const item = pending.slice(0, split)
                pending = pending.slice(split + 2)
                const note = JSON.parse(item.slice(6))
                if (note.type === 'change') received.set(note.module, note.revision)
              }
            })
          } else if (gates.has(logout)) {
            // An unanswered POST on a reused socket can be transparently
            // retried. Keep the pending logout on its own fresh connection.
            res.setHeader('Connection', 'close')
          }
          res.writeHead(response.statusCode, response.headers)
          response.pipe(res)
        } else {
          const chunks = []
          response.on('data', (chunk) => chunks.push(chunk))
          response.on('end', async () => {
            const status = response.statusCode
            const lost = await gate.capture(
              req.url === logout ? { status, setsCookie: Object.hasOwn(response.headers, 'set-cookie') } : status,
            )
            if (lost === 'truncate' && !res.destroyed) {
              res.writeHead(response.statusCode, response.headers)
              res.write('{')
              setTimeout(() => res.destroy(), 40)
              return
            }
            if (lost) return res.destroy()
            if (!res.destroyed)
              res.writeHead(response.statusCode, response.headers).end(Buffer.concat(chunks))
          })
        }
      },
    )
    res.once('close', () => call.destroy())
    call.on('error', () => res.destroy())
    call.end(body)
  }
  const upstreamWs = origin.replace(/^http:/, 'ws:') + '/api/socket'
  server.on('upgrade', (req, socket, head) => {
    if (!valid(req) || req.headers.origin !== url || req.url !== '/api/socket' || blocked)
      return socket.destroy()
    socket.on('error', () => socket.destroy())
    const src = new WebSocket(upstreamWs, {
      origin,
      headers: { cookie: req.headers.cookie ?? '' },
      perMessageDeflate: false,
    })
    const requests = new Map()
    const end = () => {
      if (src.readyState !== WebSocket.CLOSED) src.terminate()
      socket.destroy()
    }
    src.on('error', end)
    socket.once('close', () => src.terminate())
    src.on('open', () =>
      wss.handleUpgrade(req, socket, head, (down) => {
        const pair = { down, end }
        connections.ws.add(pair)
        down.on('error', end)
        down.on('close', () => {
          connections.ws.delete(pair)
          src.terminate()
        })
        src.once('close', () => down.terminate())
        down.on('message', async (b) => {
          const packet = JSON.parse(b)
          log.push({ via: 'ws', action: packet.action ?? packet.type, reference: packet.input?.reference })
          if (blocked) return end()
          if (packet.type === 'request') {
            const gate = gates.get('out:' + packet.action)
            if (gate && (await gate.capture('ready'))) return end()
            requests.set(packet.id, packet.action)
          }
          if (src.readyState === WebSocket.OPEN) src.send(b, { binary: false })
        })
        src.on('message', async (b) => {
          const packet = JSON.parse(b)
          if (packet.type === 'response') {
            const action = requests.get(packet.id)
            requests.delete(packet.id)
            if (action && (await gates.get(action)?.capture(packet.response.kind))) return end()
          }
          if (down.readyState === WebSocket.OPEN) down.send(b, { binary: false })
        })
      }),
    )
  })

  return {
    url,
    log,
    hold,
    loseReads(value) {
      loseReads = value
    },
    dropped: (action) => lostReads.get(action) ?? 0,
    delivered: (module) => received.get(module),
    block(v) {
      blocked = v
    },
    cut() {
      for (const c of connections.ws) c.end()
      for (const c of connections.sse) c.destroy()
    },
    ready() {
      return connections.ws.size === 1 && connections.sse.size === 1
    },
    counts() {
      return [connections.ws.size, connections.sse.size]
    },
    repeat(module, revision) {
      for (const { down } of connections.ws) down.send(JSON.stringify({ type: 'change', module, revision }))
    },
    async close() {
      for (const release of releases) release(true)
      for (const c of sockets) c.destroy()
      wss.close()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}
