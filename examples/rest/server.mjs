// Serve a fixed set of public assets and the existing catalog on loopback.
import { once } from 'node:events'
import { readFileSync, readdirSync, realpathSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, relative } from 'node:path'
import { catalog } from './catalog.mjs'

const here = import.meta.dirname
const mime = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript', '.wasm': 'application/wasm',
}

export async function serve() {
  const files = new Map()
  function asset(route, path) {
    if (realpathSync(path) !== path) throw Error('Expected a local asset')
    files.set(route, { type: mime[extname(path)], bytes: readFileSync(path) })
  }
  asset('/', join(here, 'index.html'))
  for (const name of ['app.mjs', 'style.css']) asset('/' + name, join(here, name))
  for (const folder of ['', 'runtime', 'adapters']) {
    const dir = join(here, 'dist/kkwari', folder)
    if (realpathSync(dir) !== dir) throw Error('Expected a local directory')
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !/^(?:[a-z-]+\.mjs|engine\.wasm)$/.test(entry.name)) continue
      const file = join(dir, entry.name)
      asset('/' + relative(here, file), file)
    }
  }
  const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; " +
      "img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
    if (req.headers.host !== host) return res.writeHead(403).end()
    if (!req.url.startsWith('/')) return res.writeHead(400).end()
    const url = new URL('http://' + host + req.url)
    if (url.pathname === '/catalog/paper.json') return catalog(req, res, url.searchParams)
    const file = files.get(req.url)
    if (!file) return res.writeHead(404).end()
    if (req.method !== 'GET') return res.writeHead(405).end()
    res.writeHead(200, { 'Content-Type': file.type }).end(file.bytes)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const host = '127.0.0.1:' + server.address().port
  return server
}

if (process.argv[1] === import.meta.filename) {
  const server = await serve()
  console.log('Paper inventory on http://127.0.0.1:' + server.address().port + '/')
}
