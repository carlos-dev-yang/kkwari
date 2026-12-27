// Interrupt only the notification path. All events and REST responses come
// from a real Go process. The test never supplies a synthetic cart or order.
import { once } from 'node:events'
import { createServer, request } from 'node:http'
import { readFileSync } from 'node:fs'
import { startFolio } from '../../server/folio/site.mjs'
import { demo } from './helper.mjs'

export async function interruptible(t, eventIdle) {
  const { api, file } = await demo(t)
  let mode = 'pass',
    connections = 0,
    writes = 0,
    held = 0,
    lastNotice,
    cutTime
  const proxy = createServer((req, res) => {
    const events = req.url === '/v1/events'
    if (events) connections++
    if (events && mode === 'deny') {
      // Go's own authorization check rejects this revoked notification key.
      req.headers.authorization = 'Bearer revoked'
    }
    if (req.method === 'PUT') writes++
    const dest = new URL(api.url + req.url)
    const upstream = request(
      dest,
      { method: req.method, headers: { ...req.headers, host: dest.host } },
      (reply) => {
        res.writeHead(reply.statusCode, reply.headers)
        reply.on('data', (part) => {
          if (events && (mode === 'pause' || (mode === 'once' && connections === 1))) held++
          else res.write(part)
        })
        reply.on('end', () => res.end())
        reply.on('error', () => res.destroy())
      },
    )
    upstream.on('error', () => res.destroy())
    res.on('close', () => upstream.destroy())
    req.pipe(upstream)
  })
  proxy.listen(0, '127.0.0.1')
  await once(proxy, 'listening')
  t.after(() => {
    proxy.closeAllConnections()
    proxy.close()
  })
  const app = await startFolio({
    api: { ...api, url: 'http://127.0.0.1:' + proxy.address().port },
    eventIdle,
    trace(event) {
      if (event.type === 'notice') lastNotice = performance.now()
      if (event.type === 'idle' && cutTime === undefined) cutTime = performance.now() - lastNotice
    },
  })
  t.after(app.close)
  return {
    urls: app.urls,
    holdOnce: () => {
      mode = 'once'
    },
    held: () => held,
    cut: () => cutTime,
    hub: app.hub,
    hold: () => {
      mode = 'pause'
    },
    release: () => {
      mode = 'pass'
    },
    deny: () => {
      mode = 'deny'
    },
    connections: () => connections,
    writes: () => writes,
    db: () => JSON.parse(readFileSync(file)),
  }
}
