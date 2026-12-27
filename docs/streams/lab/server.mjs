// Local demonstration only. Isolate every run in its own temporary Go store.
// Neither the HTTP interface nor the UI can set roles, delay or fake a result.
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { root } from '../../../node/paths.mjs'
import { engines } from '../../../node/cores.mjs'
import { streamBundle } from '../../../scripts/stream-client.mjs'
import { subscriptions } from '../../../server/subscriptions.mjs'
import { viewBridge } from '../../../server/views.mjs'
import { startGo, buildGo } from '../../../server/folio/go.mjs'
import { openGallery } from '../../../server/gallery/task.mjs'
import { KkwariError } from '../../../runtime/host.mjs'

async function cast(task, sku) {
  const c = task.controller
  const offer = c.getSnapshot().actions.find((a) => a.action === 'gallery.cast')
  if (!offer) throw new KkwariError('NOT_ALLOWED')
  const confirmation = await c.send(offer, { sku })
  if (confirmation.code) throw new KkwariError(confirmation.code)
}
export async function startLab({ port = 0, inspect } = {}) {
  const file = (path) => readFileSync(new URL(path, import.meta.url))
  const files = new Map([
    ['/', ['text/html; charset=utf-8', file('index.html')]],
    ['/app.mjs', ['text/javascript; charset=utf-8', file('app.mjs')]],
    ['/style.css', ['text/css; charset=utf-8', file('style.css')]],
    ['/kkwari-stream.mjs', ['text/javascript; charset=utf-8', await streamBundle()]],
    ['/layers.svg', ['image/svg+xml', readFileSync(root + 'examples/folio/layers.svg')]],
    ['/prints.webp', ['image/webp', readFileSync(root + 'examples/folio/media/prints.webp')]],
  ])
  const bin = buildGo()
  const pool = engines()
  const guard = pool.create('native')
  const service = new AbortController()
  const active = new Set()
  const opening = new Set()
  let serial = 0,
    url,
    closing
  async function open() {
    if (service.signal.aborted || active.size >= 8) throw new KkwariError('UNAVAILABLE')
    const key = ++serial
    const folder = mkdtempSync(join(tmpdir(), 'kkwari-lab-'))
    const file = join(folder, 'votes')
    const life = new AbortController()
    const tasks = []
    let api,
      retiring,
      started = false
    function report(event) {
      if (!inspect) return
      if (event === 'closed') return inspect({ key, event })
      const db = JSON.parse(readFileSync(file + '.gallery', 'utf8'))
      inspect({ key, event, revision: db.Revision, receipts: db.Receipts.length, votes: db.Votes })
    }
    function close() {
      return (retiring ??= Promise.resolve().then(async () => {
        life.abort()
        await Promise.allSettled(tasks.map((t) => t.close()))
        await api?.close()
        rmSync(folder, { recursive: true, force: true })
        active.delete(close)
        report('closed')
      }))
    }
    active.add(close)
    async function task(actor, transport) {
      if (service.signal.aborted) throw new KkwariError('CLOSED')
      const t = await openGallery({ pool, api, actor, transport, signal: life.signal })
      tasks.push(t)
      return t
    }
    try {
      api = await startGo({ bin, file, gallery: true })
      await cast(await task('daon', 'sse'), 'coast')
      const peer = await task('seoyeon', 'ws')
      const { controller, observe } = await task('seoyun', 'ws')
      report('ready')
      return {
        observe,
        close,
        controller: {
          ...controller,
          async send(offer, input) {
            const receipt = await controller.send(offer, input)
            if (!started && offer.action === 'gallery.cast' && !receipt.code) {
              started = true
              report('submitted')
              // Keep serving the owner's observations. Delay just the resolution
              // of this call at the publisher boundary. Both votes use Rust.
              const { signal } = life
              await Promise.all([
                wait(6000, undefined, { signal }),
                wait(2000, undefined, { signal }).then(async () => {
                  await cast(peer, 'sun')
                  if (!signal.aborted) report('overtook')
                }),
              ])
              if (!signal.aborted) report('released')
            }
            return receipt
          },
        },
      }
    } catch (e) {
      await close()
      throw e
    }
  }
  const context = {
    signal: service.signal,
    async open() {
      const pending = open()
      opening.add(pending)
      try {
        return await pending
      } finally {
        opening.delete(pending)
      }
    },
  }
  const bridge = viewBridge(() => context, { limit: 8, decode: guard.decode })
  const host = createServer((req, res) => {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'same-origin')
    res.setHeader('X-Robots-Tag', 'noindex')
    const end = (status) => res.writeHead(status).end()
    if (!url || req.headers.host !== new URL(url).host) return end(403)
    if (req.url === '/view/stream' || req.url === '/view/intent') return bridge.handle(req, res, url)
    if (req.method !== 'GET') return end(405)
    const asset = files.get(['/', '/?transport=ws', '/?transport=sse'].includes(req.url) ? '/' : req.url)
    if (!asset) return end(404)
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; img-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self' " +
        url.replace('http:', 'ws:'),
    )
    res.writeHead(200, { 'Content-Type': asset[0] }).end(asset[1])
  })
  subscriptions(host, new Map(), () => url, new Map([['/view/socket', bridge]]))
  async function shutdown() {
    const stopped = host.listening ? new Promise((resolve) => host.close(resolve)) : Promise.resolve()
    await bridge.close()
    service.abort()
    await Promise.allSettled([...opening])
    await Promise.allSettled([...active].map((close) => close()))
    host.closeAllConnections()
    await stopped
    try {
      await guard.close()
    } catch (error) {
      // Ctrl+C reaches both the host and its foreground native child.
      // An already stopped child has no remaining slots to acknowledge.
      if (error.code !== 'ENGINE_STOPPED') throw error
    } finally {
      pool.close()
    }
  }
  const close = () => (closing ??= shutdown())
  try {
    host.listen(port, '127.0.0.1')
    await once(host, 'listening')
    url = 'http://127.0.0.1:' + host.address().port
    return { url, close, count: () => active.size }
  } catch (e) {
    await close()
    throw e
  }
}
