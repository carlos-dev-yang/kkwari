// Portable public origin. This file has no import of the lab, engine, DB,
// JavaScript framework or live action handlers. Only a closed HTTP table
// is mounted, never an arbitrary directory tree.
import { createServer } from 'node:http'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'
import { extname } from 'node:path'
import { once } from 'node:events'
import { digest, fail } from './core.mjs'
import { failurePage } from './failure.mjs'
import { encoding, representation } from '../server/accept.mjs'

const html = 'text/html',
  json = 'application/json',
  text = 'text/plain'
const types = {
  '.css': 'text/css',
  '.mjs': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.xml': 'application/xml',
  '.txt': text,
  '.md': 'text/markdown',
  '.json': json,
}
const media = (path) =>
  path.endsWith('/')
    ? html
    : path.startsWith('/.well-known/')
      ? 'application/ai-catalog+json'
      : path.startsWith('/schema/')
        ? 'application/schema+json'
        : types[extname(path)]
const mime = (type) => type + (type.startsWith('image/') ? '' : '; charset=utf-8')
const variants = {
  [html]: '',
  [json]: 'document.json',
  [text]: 'document.txt',
  'text/markdown': 'index.md',
}

function prepare(bytes, type) {
  const formats = new Map()
  if (type !== 'image/webp' && bytes.length > 280) {
    formats.set('br', brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } }))
    formats.set('gzip', gzipSync(bytes))
  }
  formats.set('identity', bytes)
  return new Map([...formats].map(([name, body]) => [name, { body, etag: '"' + digest(body) + '"' }]))
}

const matches = (header, tag, weak) =>
  header?.split(',').some((s) => {
    const item = s.trim()
    return item === '*' || (weak ? item.replace(/^W\//, '') : item) === tag
  })
async function body(req) {
  const chunks = []
  let size = 0
  for await (const bytes of req.iterator({ destroyOnReturn: false })) {
    size += bytes.length
    if (size > 4096) {
      req.resume()
      return null
    }
    chunks.push(bytes)
  }
  return Buffer.concat(chunks)
}
function headers(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; base-uri 'none'; img-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'",
  )
  res.setHeader('Cache-Control', 'private, no-store')
  res.setHeader('Vary', 'Accept, Accept-Encoding')
}

export function handler(site, { decodeInput, local, maxConcurrent = 32 } = {}) {
  let pending = 0
  const files = new Map([...site.files].map(([path, bytes]) => [path, prepare(bytes, media(path))]))
  const origin = new URL(site.origin)
  const hosts = new Set([origin.host, ...(local ? [new URL(local).host] : [])])
  return async (req, res) => {
    headers(res)
    const head = req.method === 'HEAD',
      get = head || req.method === 'GET'
    const accept = req.headers.accept
    const error = (status, code, diagnostic) => {
      if (res.destroyed) return
      res.setHeader('Cache-Control', 'private, no-store')
      res.setHeader('X-Robots-Tag', 'noindex')
      if (status === 503 || status === 429) res.setHeader('Retry-After', '5')
      const type = representation(accept, [text, html, json]) ?? text
      res.setHeader('Content-Type', mime(type))
      res.statusCode = status
      const route = req.url.split('?')[0]
      const lookup = site.lookups.get(route)
      const selected = site.pages.get(route)
      const lang = lookup?.lang ?? selected?.lang ?? (route.startsWith('/en/') ? 'en' : 'ko')
      const back =
        lookup?.back ??
        (selected
          ? new URL(selected.canonical).pathname
          : lang === 'en' && site.pages.has('/en/')
            ? '/en/'
            : '/')
      if (type === html) res.setHeader('Content-Language', lang)
      if (head) return res.end()
      if (type === json)
        return res.end(JSON.stringify({ error: code, ...(diagnostic ? { diagnostic } : {}) }))
      return res.end(type === html ? failurePage(status, lang, back) : code + '\n')
    }
    const busy = () => error(429, 'BUSY')
    try {
      if (!hosts.has(req.headers.host)) return error(421, 'WRONG_HOST')
      if (!req.url.startsWith('/') || req.url.startsWith('//') || req.url.includes('#'))
        return error(400, 'INVALID_TARGET')
      let path = req.url.split('?')[0]
      const active = site.lookups.has(path)
      if (active ? req.method !== 'POST' : !get) {
        res.setHeader('Allow', active ? 'POST' : 'GET, HEAD')
        return error(405, 'METHOD_NOT_ALLOWED')
      }
      if (active) {
        const sender = req.headers.origin
        if (
          (sender && sender !== site.origin && sender !== local) ||
          req.headers['sec-fetch-site'] === 'cross-site'
        )
          return error(403, 'FORBIDDEN')
        const type = representation(accept, [html, json])
        if (!type || !encoding(req.headers['accept-encoding'], ['identity']))
          return error(406, 'NOT_ACCEPTABLE')
        const ct = req.headers['content-type']?.toLowerCase() ?? ''
        const match = /^(application\/(?:json|x-www-form-urlencoded))\s*(?:;\s*charset=utf-8)?$/.exec(ct)
        if (!match || req.headers['content-encoding']) return error(415, 'UNSUPPORTED_MEDIA_TYPE')
        if (pending >= maxConcurrent) return busy()
        pending++
        try {
          const raw = await body(req)
          if (raw === null) return error(413, 'TOO_LARGE')
          let input
          try {
            input = decodeInput(match[1], raw)
          } catch (e) {
            if (!e.diagnostic) throw e
            return error(400, 'INVALID_INPUT', e.diagnostic)
          }
          const { doc, bytes } = await site.current(path, input, type === json ? 'json' : 'html')
          res.setHeader('Relay-Revision', doc.revision)
          res.setHeader('Content-Language', doc.lang)
          res.setHeader('X-Robots-Tag', 'noindex')
          res.setHeader('Content-Type', mime(type))
          res.setHeader('Content-Length', bytes.length)
          return res.end(bytes)
        } finally {
          pending--
        }
      }
      if (site.redirects.has(path)) {
        res.writeHead(308, { Location: site.redirects.get(path), 'Cache-Control': 'public, max-age=300' })
        return res.end()
      }
      if (site.gone.has(path)) return error(410, 'GONE')
      const index = site.indexes?.has(path)
      if (!files.has(path) && !site.pages.has(path) && !index) return error(404, 'NOT_FOUND')
      const directory = path.endsWith('/')
      const type = representation(accept, directory ? Object.keys(variants) : [media(path)])
      if (!type) return error(406, 'NOT_ACCEPTABLE')
      if (directory) path += variants[type]
      const page = site.pages.get(path)
      // A read-only consumer must be able to distinguish a changed revision
      // from a network failure across origins. Live lookups stay same-origin.
      if (page && type !== html) res.setHeader('Access-Control-Allow-Origin', '*')
      const pins = new URLSearchParams(req.url.slice(req.url.indexOf('?') + 1)).getAll('v')
      if (page && (pins.length > 1 || pins.some((s) => !/^[0-9a-f]{64}$/.test(s))))
        return error(400, 'INVALID_REVISION')
      let formats = files.get(path),
        revision = page?.revision
      if (!formats && (page || index)) {
        if (pending >= maxConcurrent) return busy()
        pending++
        try {
          if (index) formats = prepare(await site.index(path), type)
          else {
            const response = await site.dynamic(page)
            revision = response.revision
            formats = prepare(response.bytes, type)
          }
        } finally {
          pending--
        }
      }
      if (page && pins.length && pins[0] !== revision) return error(409, 'REVISION_CHANGED')
      const coding = encoding(req.headers['accept-encoding'], formats.keys())
      if (!coding) return error(406, 'NOT_ACCEPTABLE')
      const { body: bytes, etag } = formats.get(coding)
      if (req.headers['if-match'] && !matches(req.headers['if-match'], etag, false))
        return error(412, 'PRECONDITION_FAILED')
      if (page) {
        res.setHeader('Content-Language', page.lang)
        res.setHeader('Relay-Revision', revision)
        res.setHeader(
          'Link',
          [
            '<' + page.canonical + '>; rel="canonical"',
            '<' + page.canonical + 'index.md?v=' + revision + '>; rel="alternate"; type="text/markdown"',
            '<' + site.origin + '/llms.txt>; rel="describedby"; type="text/plain"',
            '<' +
              site.origin +
              '/.well-known/ai-catalog.json>; rel="ai-catalog"; type="application/ai-catalog+json"',
            '<' +
              page.canonical +
              'document.json?v=' +
              revision +
              '>; rel="alternate"; type="application/json"',
            '<' + page.canonical + 'document.txt?v=' + revision + '>; rel="alternate"; type="text/plain"',
            '<' +
              site.origin +
              '/schema/document-v1.json>; rel="describedby"; type="application/schema+json"',
          ].join(', '),
        )
        if (type !== html) {
          res.setHeader('Content-Location', path + '?v=' + revision)
          res.setHeader('X-Robots-Tag', 'noindex')
          res.setHeader('Access-Control-Expose-Headers', 'Relay-Revision, ETag, Link, Content-Location')
        }
      }
      if (path.startsWith('/schema/') || path.startsWith('/.well-known/') || path === '/llms.txt') {
        res.setHeader('X-Robots-Tag', 'noindex')
        res.setHeader('Access-Control-Allow-Origin', '*')
      }
      res.setHeader('Content-Type', mime(type))
      res.setHeader(
        'Cache-Control',
        path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'public, no-cache',
      )
      res.setHeader('ETag', etag)
      if (coding !== 'identity') res.setHeader('Content-Encoding', coding)
      if (matches(req.headers['if-none-match'], etag, true)) {
        res.statusCode = 304
        return res.end()
      }
      res.setHeader('Content-Length', bytes.length)
      res.end(head ? undefined : bytes)
    } catch {
      if (res.headersSent) return res.destroy()
      error(503, 'SOURCE_UNAVAILABLE')
    }
  }
}

// A loopback reference server. Use handler() behind an existing HTTPS edge,
// or upload only the verified site/ tree with the corresponding route rules.
export async function listen(create, { port = 0, ...options } = {}) {
  let serve
  const server = createServer({ requestTimeout: 10000, headersTimeout: 10000 }, (req, res) => {
    if (!serve) {
      res.writeHead(503, { 'Retry-After': 5, 'Cache-Control': 'no-store' })
      return res.end()
    }
    return serve(req, res)
  })
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port
  const close = () => new Promise((resolve) => server.close(resolve))
  try {
    let current = await create(url)
    const prepareHandler = (snapshot) => handler(snapshot, { ...options, local: url })
    serve = prepareHandler(current)
    if (!current.releaseId) return { url, close }
    // Only portable releases opt in. The old table handles all requests
    // until every byte of the new table has been checked and prepared.
    let pending
    async function switchRelease() {
      const next = await create(url)
      if (
        !next.releaseId ||
        current.origin !== next.origin ||
        current.demo !== next.demo ||
        current.runtimeHash !== next.runtimeHash
      )
        fail('RESTART_REQUIRED')
      if (current.releaseId === next.releaseId) return current.releaseId
      const files = new Map(next.files)
      for (const [path, bytes] of current.files) {
        if (path.startsWith('/assets/') && !files.has(path)) files.set(path, bytes)
      }
      const ready = prepareHandler({ ...next, files })
      current = next
      serve = ready
      return next.releaseId
    }
    const reload = () =>
      (pending ??= switchRelease().finally(() => {
        pending = undefined
      }))
    return { url, close, reload }
  } catch (e) {
    await close()
    throw e
  }
}
