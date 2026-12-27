// Three isolated local account origins, one Go service. An application binds
// actor and grants on the server. No actor or scope travels with an intent.
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { join, basename } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { streamBundle } from '../../scripts/stream-client.mjs'
import { root, engines } from '../../node/cores.mjs'
import { viewBridge } from '../views.mjs'
import { openTask, startHub } from './session.mjs'
import { subscriptions } from '../subscriptions.mjs'
import { startGo } from './go.mjs'

const actors = { seoyun: '한서윤', daon: '이다온', seoyeon: '김서연' }
const tasks = { shop: 'market', live: 'pulse', feed: 'social' }
const title = { shop: '프린트 스토어', live: '라이브 리포트', feed: '피드', room: '라이브 룸' }
const assetRoot = join(root, 'examples/folio')
async function assets() {
  const files = new Map()
  const add = (path, body, type) => {
    const compressed = type.startsWith('image/') ? null : gzipSync(body)
    files.set(path, { type, body, compressed })
  }
  const result = await build({
    absWorkingDir: assetRoot,
    entryPoints: Object.keys(title).map((name) => name + '.jsx'),
    bundle: true,
    conditions: ['kkwari-host'],
    external: ['/assets/kkwari.mjs'],
    format: 'esm',
    target: 'es2022',
    jsx: 'automatic',
    minify: true,
    splitting: true,
    outdir: 'assets',
    write: false,
    legalComments: 'none',
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  add('/assets/kkwari.mjs', await streamBundle(), 'text/javascript; charset=utf-8')
  add('/assets/relay.mjs', "export * from './kkwari.mjs'\n", 'text/javascript; charset=utf-8')
  for (const file of result.outputFiles)
    add('/assets/' + basename(file.path), file.contents, 'text/javascript; charset=utf-8')
  for (const name of ['base', ...Object.keys(title)])
    add('/assets/' + name + '.css', readFileSync(join(assetRoot, name + '.css')), 'text/css; charset=utf-8')
  for (const name of ['prints', 'people', 'room'])
    add('/media/' + name + '.webp', readFileSync(join(assetRoot, 'media', name + '.webp')), 'image/webp')
  add('/layers.svg', readFileSync(join(assetRoot, 'layers.svg')), 'image/svg+xml')
  return files
}
function html(key, actor, urls) {
  const accounts = Object.entries(actors).map(([name, label]) => ({ name, label, url: urls[name] }))
  return `<!doctype html>
<html lang="ko"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><meta name="referrer" content="no-referrer">
<title>${title[key]} · Folio</title>
<link rel="icon" href="/layers.svg"><link rel="stylesheet" href="/assets/base.css">
<link rel="stylesheet" href="/assets/${key}.css">
<script type="module" src="/assets/${key}.js"></script>
</head><body><div id="app" data-screen="${key}" data-actor="${actor}" data-accounts='${JSON.stringify(accounts)}'>
<main><h1>${title[key]}</h1><p role="status">연결하고 있습니다.</p><noscript>이 로컬 업무 예제를 사용하려면 자바스크립트를 켜 주세요.</noscript></main>
</div></body></html>`
}

export async function startFolio({
  base = 0,
  port = 0,
  delivery,
  file,
  bin,
  target = 'native',
  intercept,
  trace,
  clock = true,
  eventIdle,
  ttl,
  api: provided,
} = {}) {
  const files = await assets()
  const pool = engines()
  // Reuse the stateless Rust codec, including while serving a dev build.
  const guard = pool.create('native')
  const sites = [],
    bridges = [],
    contexts = []
  const urls = {}
  let api, hub, closing
  async function closeAll() {
    for (const life of contexts) life.abort()
    await Promise.allSettled(bridges.map((b) => b.close()))
    await Promise.allSettled(
      sites.map(async (s) => {
        if (s.listening) {
          const closed = once(s, 'close')
          s.close()
          s.closeAllConnections()
          await closed
        }
      }),
    )
    await hub?.close()
    await guard.close().catch(() => {})
    pool.close()
    if (!provided) await api?.close()
  }
  const close = () => (closing ??= closeAll())
  try {
    api = provided ?? (await startGo({ file, bin, port, delivery }))
    hub = await startHub({ api, pool, trace, idle: eventIdle })
    let index = 0
    for (const actor of Object.keys(actors)) {
      const routes = new Map()
      for (const [key, module] of Object.entries(tasks)) {
        const life = new AbortController()
        contexts.push(life)
        const context = Object.freeze({
          signal: life.signal,
          open: () =>
            openTask({ pool, api, hub, actor, module, signal: life.signal, target, intercept, trace, clock }),
        })
        const bridge = viewBridge(() => context, { ttl, decode: guard.decode })
        routes.set(key, bridge)
        bridges.push(bridge)
      }
      const host = createServer(async (req, res) => {
        const url = urls[actor]
        const end = (status, body = '') => {
          res.writeHead(status)
          res.end(body)
        }
        try {
          res.setHeader('X-Content-Type-Options', 'nosniff')
          res.setHeader('Cache-Control', 'private, no-store')
          res.setHeader('X-Robots-Tag', 'noindex')
          res.setHeader('Referrer-Policy', 'no-referrer')
          res.setHeader(
            'Content-Security-Policy',
            `default-src 'none'; base-uri 'none'; img-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self' ${url?.replace('http:', 'ws:')}; form-action 'self'; frame-ancestors 'none'`,
          )
          if (!url || req.headers.host !== new URL(url).host || !req.url.startsWith('/')) return end(403)
          const route = /^\/(shop|live|feed)\/view\/(open|send|stream|intent)$/.exec(req.url)
          if (route) {
            req.url = '/view/' + route[2]
            return await routes.get(route[1]).handle(req, res, url)
          }
          if (!['GET', 'HEAD'].includes(req.method)) return end(405)
          const path = req.url.split('?')[0]
          if (path === '/') {
            res.setHeader('location', '/shop')
            return end(302)
          }
          const key = path.slice(1)
          if (Object.hasOwn(title, key)) {
            res.setHeader('Content-Type', 'text/html; charset=utf-8')
            return end(200, html(key, actor, urls))
          }
          const file = files.get(path)
          if (!file) return end(404)
          res.setHeader('Content-Type', file.type)
          if (file.compressed) {
            res.setHeader('Vary', 'Accept-Encoding')
            if (/\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) {
              res.setHeader('Content-Encoding', 'gzip')
              return end(200, file.compressed)
            }
          }
          return end(200, file.body)
        } catch {
          if (res.headersSent) res.destroy()
          else end(500)
        }
      })
      subscriptions(
        host,
        new Map([...routes].map(([key, route]) => ['/' + key + '/view/events', route])),
        () => urls[actor],
        new Map([...routes].map(([key, route]) => ['/' + key + '/view/socket', route])),
      )
      sites.push(host)
      host.listen(base ? base + index++ : 0, '127.0.0.1')
      await once(host, 'listening')
      urls[actor] = 'http://127.0.0.1:' + host.address().port
    }
    return { urls, api, hub, close }
  } catch (e) {
    await close()
    throw e
  }
}
