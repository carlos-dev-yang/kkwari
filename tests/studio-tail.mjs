// The upstream returns its real Studio NDJSON. Forward all bytes verbatim,
// then hold the HTTP terminator. No interception of a renderer or command.
import { createServer, request } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'

export async function delayedEnd(upstream) {
  const site = new URL(upstream)
  assert.equal(site.hostname, '127.0.0.1')
  const deliveries = []
  let origin
  const proxy = createServer((req, res) => {
    if (
      !origin ||
      req.headers.host !== origin.host ||
      (req.headers.origin && req.headers.origin !== origin.origin)
    ) {
      res.writeHead(403).end()
      return
    }
    const headers = { ...req.headers, host: site.host }
    if (headers.origin) headers.origin = site.origin
    const out = request(site, { path: req.url, method: req.method, headers }, (incoming) => {
      res.writeHead(incoming.statusCode, incoming.headers)
      if (req.url !== '/studio/send' || incoming.statusCode !== 200) return incoming.pipe(res)
      incoming.pipe(res, { end: false })
      incoming.once('end', () => {
        const sent = performance.now()
        setTimeout(() => {
          deliveries.push(Math.round(performance.now() - sent))
          res.end()
        }, 200)
      })
    })
    out.on('error', (e) => res.destroy(e))
    req.pipe(out)
  })
  proxy.listen(0, '127.0.0.1')
  await once(proxy, 'listening')
  origin = new URL('http://127.0.0.1:' + proxy.address().port)
  return {
    url: origin.origin + '/studio',
    deliveries,
    async close() {
      const task = once(proxy, 'close')
      proxy.close()
      proxy.closeAllConnections()
      await task
    },
  }
}
