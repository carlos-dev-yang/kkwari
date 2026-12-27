import { createServer } from 'node:http'
import { readFileSync, readdirSync } from 'node:fs'
import { extname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { readBody } from './io.mjs'
import { InvalidDocument } from '../node/guard.mjs'
import { createApi } from './api.mjs'
import { root } from '../node/cores.mjs'
import { KkwariError } from '../runtime/host.mjs'

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
}
function loadAssets() {
  const assets = new Map()
  const examples = new Map()
  const base = root + 'dist/site/'
  const release = readFileSync(root + 'dist/release', 'utf8').trim()
  for (const name of readdirSync(base, { recursive: true })) {
    const type = mime[extname(name)]
    if (!type || (name.startsWith('assets/') && !name.startsWith('assets/' + release + '/'))) continue
    if (name.startsWith('lab-shell/') && !name.startsWith('lab-shell/' + release + '/')) continue
    const bytes = readFileSync(base + name)
    const gzip = !type.startsWith('image/') && bytes.length > 512 ? gzipSync(bytes, { level: 9 }) : null
    if (name.startsWith('lab-shell/'))
      examples.set(name.split('/').at(-1).slice(0, -5), { bytes, gzip, type })
    else assets.set('/' + name, { bytes, gzip, type })
  }
  assets.set('/', assets.get('/index.html'))
  return { assets, examples }
}

export async function start(port = 4173, options = {}) {
  const { assets, examples } = loadAssets()
  const studio = options.studio
    ? (await import('./studio.mjs')).createStudio(options.studio, options.lifecycle)
    : null
  if (studio) assets.set('/favicon.ico', assets.get('/studio-ui/layers.svg'))
  const api = createApi()
  const server = createServer(async (req, res) => {
    const host = '127.0.0.1:' + server.address().port
    const path = req.url.split('?')[0]
    // This is the private lab origin. The publishable site has its own
    // closed route table and never resolves these files or session APIs.
    res.setHeader('X-Robots-Tag', 'noindex')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    )
    res.setHeader('Cache-Control', 'no-store')
    const json = (data) => {
      res.setHeader('Content-Type', mime['.json'])
      res.end(JSON.stringify(data))
    }
    const write = (value) => {
      if (res.destroyed) return
      if (!res.headersSent) res.setHeader('Content-Type', 'application/x-ndjson')
      res.write(JSON.stringify(value) + '\n')
    }
    try {
      if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://' + host)) {
        throw new KkwariError('FORBIDDEN')
      }
      if (req.method === 'GET' || req.method === 'HEAD') {
        if (studio && path === '/studio') return await studio.get(req, res, 'http://' + host)
        const example =
          path === '/' || path === '/index.html'
            ? new URL(req.url, 'http://' + host).searchParams.get('example')
            : null
        const asset = examples.get(example) ?? assets.get(path)
        if (!asset) throw new KkwariError('NOT_FOUND')
        const compressed = asset.gzip && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')
        const content = compressed ? asset.gzip : asset.bytes
        res.setHeader('Content-Type', asset.type)
        res.setHeader('Vary', 'Accept-Encoding')
        if (compressed) res.setHeader('Content-Encoding', 'gzip')
        res.setHeader('Content-Length', content.length)
        res.setHeader(
          'Cache-Control',
          path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
        )
        return res.end(req.method === 'HEAD' ? undefined : content)
      }
      if (req.method !== 'POST') throw new KkwariError('INVALID_INPUT')
      const body = await readBody(req, path === '/lab/compare' ? 524288 : 65536, path)
      const route =
        studio && ['/studio/send', '/studio/effect', '/studio/close'].includes(path) ? studio : api
      const data = await route.post(path, body, write)
      if (res.headersSent || data === undefined) res.end()
      else json(data)
    } catch (err) {
      if (res.destroyed) return
      if (res.headersSent) {
        write({ error: err instanceof KkwariError ? err.code : 'INTERNAL_ERROR' })
        return res.end()
      }
      if (err instanceof InvalidDocument) {
        res.statusCode = err.code === 'NOT_FOUND' ? 404 : err.code === 'INCOMPATIBLE' ? 409 : 400
        return json({ error: err.code, diagnostic: err.diagnostic })
      }
      if (!(err instanceof KkwariError)) {
        res.statusCode = 500
        return json({ error: 'INTERNAL_ERROR' })
      }
      const code = err.code
      res.statusCode =
        {
          NOT_ALLOWED: 403,
          STALE_VIEW: 409,
          FORBIDDEN: 403,
          NOT_FOUND: 404,
          TOO_LARGE: 413,
          BUSY: 429,
          INCOMPATIBLE: 409,
        }[code] ?? 400
      json({ error: code })
    }
  })
  server.on('close', () => api.close())
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  return {
    url: 'http://127.0.0.1:' + server.address().port,
    close: async () => {
      await new Promise((resolve) => server.close(resolve))
      await studio?.close()
    },
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const app = await start(Number(process.env.PORT ?? 4173))
  console.log('kkwari Engine Lab  ' + app.url)
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => app.close())
}
