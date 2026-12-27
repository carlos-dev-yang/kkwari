import { createServer } from 'node:http'
import { once } from 'node:events'
import { engines } from '../../node/cores.mjs'
import { startGo } from '../folio/go.mjs'
import { viewBridge } from '../views.mjs'
import { subscriptions } from '../subscriptions.mjs'
import { openGallery } from './task.mjs'
import { galleryAssets } from './assets.mjs'
import { galleryPort } from './port.mjs'

const profiles = {
  seoyun: ['vote', '한서윤', 'ws'],
  daon: ['vote', '이다온', 'sse'],
  seoyeon: ['vote', '김서연', 'ws'],
  curator: ['host', '진행자', 'sse'],
  wall: ['wall', '전광판', 'ws'],
}
const title = { vote: '관객 투표', host: '투표 진행실', wall: '전광판' }
function html(config) {
  const { screen } = config
  return `<!doctype html>
<html lang="ko"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><meta name="referrer" content="same-origin">
<title>${title[screen]} · Folio</title><link rel="icon" href="/layers.svg">
<link rel="stylesheet" href="/assets/site.css"><script type="module" src="/assets/${screen}.js"></script></head>
<body data-gallery='${JSON.stringify(config)}'><div id="app"><main><h1>${title[screen]}</h1><p role="status">전시실에 연결하고 있습니다.</p><noscript>이 실시간 데모는 자바스크립트를 사용합니다.</noscript></main></div></body></html>`
}

// Each loopback origin stands in for a different authenticated application.
// The path, authority and backend binding cannot be selected by the UI.
export async function startGallery({
  base = 0,
  port = 0,
  file,
  bin,
  api: provided,
  target = 'native',
  upstream,
  pkg,
  trace,
  ttl,
  intercept,
  beforeResult,
  headless = false,
} = {}) {
  const asset = headless ? undefined : await galleryAssets(pkg)
  const pool = engines()
  const guard = pool.create('native')
  const urls = {},
    contexts = new Map(),
    ports = new Map(),
    sites = [],
    bridges = []
  let api, closing
  async function stop() {
    for (const ctx of contexts.values()) ctx.life.abort()
    await Promise.allSettled(bridges.map((b) => b.close()))
    await Promise.allSettled(
      sites.map(async (host) => {
        if (!host.listening) return
        const finished = once(host, 'close')
        host.close()
        host.closeAllConnections()
        await finished
      }),
    )
    await guard.close().catch(() => {})
    pool.close()
    if (!provided) await api?.close()
  }
  const close = () => (closing ??= stop())
  try {
    api = provided ?? (await startGo({ bin, file, port, gallery: true }))
    if (!api.galleryKeys) throw Error('Go gallery service is disabled')
    let index = 0
    for (const [actor, [screen, label, configured]] of Object.entries(profiles)) {
      const life = new AbortController(),
        sessions = new Set()
      const source = upstream ?? configured
      const context = Object.freeze({
        signal: life.signal,
        async open() {
          const task = await openGallery({
            actor,
            pool,
            api,
            target,
            transport: source,
            signal: life.signal,
            trace,
            intercept,
          })
          sessions.add(task)
          return {
            controller: task.controller,
            observe: task.observe,
            close() {
              sessions.delete(task)
              return task.close()
            },
          }
        },
      })
      contexts.set(actor, { life, sessions })
      const bridge = viewBridge(() => context, {
        ttl,
        decode: guard.decode,
        beforeResult: beforeResult ? () => beforeResult(actor) : undefined,
      })
      bridges.push(bridge)
      const worker = screen !== 'host' && !!pkg
      const path = '/' + screen
      const port = worker
        ? galleryPort({
            api,
            actor,
            transport: source,
            decode: guard.decode,
            signal: life.signal,
            trace,
            ttl,
            intercept,
          })
        : null
      if (port) ports.set(actor, port)
      const host = createServer(async (req, res) => {
        const origin = urls[actor]
        const end = (status, body = '') => {
          res.writeHead(status)
          res.end(body)
        }
        try {
          if (!origin || req.headers.host !== new URL(origin).host || !req.url.startsWith('/'))
            return end(403)
          res.setHeader('Cache-Control', 'private, no-store')
          res.setHeader('X-Content-Type-Options', 'nosniff')
          res.setHeader('X-Robots-Tag', 'noindex')
          res.setHeader('Referrer-Policy', 'same-origin')
          res.setHeader(
            'Content-Security-Policy',
            `default-src 'none'; base-uri 'none'; img-src 'self'; style-src 'self'; script-src 'self'${worker ? " 'wasm-unsafe-eval'" : ''}; worker-src 'self'; connect-src 'self' ${origin.replace('http:', 'ws:')}; form-action 'self'; frame-ancestors 'none'`,
          )
          if ([path + '/view/stream', path + '/view/intent'].includes(req.url)) {
            req.url = req.url.slice(path.length)
            return await bridge.handle(req, res, origin)
          }
          if (
            worker &&
            req.method === 'GET' &&
            req.url === path + '/facts/stream' &&
            req.headers.accept?.includes('text/event-stream')
          )
            return await port.events(req, res, origin)
          if (worker && req.url === path + '/facts/command') return await port.submit(req, res, origin)
          if (!['GET', 'HEAD'].includes(req.method)) return end(405)
          if (req.url === '/') {
            res.setHeader('location', path)
            return end(302)
          }
          if (req.url.split('?')[0] === path && !headless) {
            res.setHeader('Content-Type', 'text/html; charset=utf-8')
            const links = Object.entries(profiles).map(([name, [page, label]]) => ({
              name,
              page,
              label,
              url: urls[name] + '/' + page,
            }))
            return end(200, html({ actor, screen, label, source, worker, target, links }))
          }
          if (!worker && req.url.startsWith('/engine/')) return end(404)
          if (!asset?.(req.url, req, res)) end(404)
        } catch {
          if (res.headersSent) res.destroy()
          else end(500)
        }
      })
      const readonly = new Map(),
        duplex = new Map([[path + '/view/socket', bridge]])
      if (port) (screen === 'wall' ? readonly : duplex).set(path + '/facts/socket', port)
      subscriptions(host, readonly, () => urls[actor], duplex)
      sites.push(host)
      host.listen(base ? base + index++ : 0, '127.0.0.1')
      await once(host, 'listening')
      urls[actor] = 'http://127.0.0.1:' + host.address().port
    }
    // In-process fault injection only. No network endpoint exposes these controls.
    return {
      urls,
      api,
      close,
      countPorts: (actor) => ports.get(actor)?.count() ?? 0,
      count: (actor) => contexts.get(actor).sessions.size,
      revoke: (actor) => contexts.get(actor).life.abort(),
      disconnect(actor) {
        ports.get(actor)?.close('DISCONNECTED')
        for (const task of contexts.get(actor).sessions) task.disconnect()
      },
    }
  } catch (e) {
    await close()
    throw e
  }
}
