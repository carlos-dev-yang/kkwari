// Loopback only. Read the public files once, never a path supplied by a request.
import { once } from 'node:events'
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, relative } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const here = import.meta.dirname
const build = join(here, 'dist/kkwari')
const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript', '.wasm': 'application/wasm',
}

function assets() {
  const files = new Map()
  function add(route, file) {
    if (realpathSync(file) !== file) throw Error('Serve regular files only')
    files.set(route, { type: types[extname(file)], data: readFileSync(file) })
  }
  add('/', join(here, 'index.html'))
  for (const name of ['app.mjs', 'style.css']) add('/' + name, join(here, name))
  // Only the public modules and Wasm in this build. No source tree or workspace root.
  for (const folder of [build, join(build, 'runtime'), join(build, 'adapters')]) {
    if (!existsSync(folder)) continue
    if (realpathSync(folder) !== folder) throw Error('Expected a local build directory')
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (!entry.isFile() || !/^(?:[a-z-]+\.mjs|engine\.wasm)$/.test(entry.name)) continue
      const file = join(folder, entry.name)
      add('/' + relative(here, file), file)
    }
  }
  return files
}

export async function serve() {
  const files = assets()
  let firstTapeCheck = true
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; " +
      "img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
    const reply = (status, body) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))
    if (req.headers.host !== host) return reply(403)
    if (req.url !== '/api/effect') {
      const asset = files.get(req.url)
      if (!asset) return reply(404)
      if (req.method !== 'GET') return reply(405)
      return res.writeHead(200, { 'Content-Type': asset.type }).end(asset.data)
    }

    if (req.method !== 'POST') return reply(405)
    if (req.headers.origin !== 'http://' + host) return reply(403)
    if (req.headers['content-type']?.split(';')[0] !== 'application/json') return reply(415)
    let request
    try {
      const chunks = []
      let size = 0
      for await (const bytes of req) {
        size += bytes.length
        if (size > 1024) return reply(413)
        chunks.push(bytes)
      }
      request = JSON.parse(Buffer.concat(chunks).toString())
    } catch {
      return reply(400)
    }
    const itemId = request?.input?.itemId
    if (request?.action !== 'stock.read' || Object.keys(request).length !== 2 ||
        typeof itemId !== 'string' || Object.keys(request.input).length !== 1) return reply(400)

    // Synthetic inventory. The client must reject a fact about a different item.
    const fact = (id, available) => reply(200, { kind: 'fact', api: 1, data: { itemId: id, available } })
    switch (itemId) {
      case 'ink': return fact('ink', 42)
      case 'paper':
        await delay(2000)
        return fact('paper', 120)
      case 'tape':
        if (!firstTapeCheck) return fact('tape', 8)
        firstTapeCheck = false
        return reply(503)
      case 'box': return fact('ink', 42)
      case 'private': return reply(401)
      default: return reply(400)
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const host = '127.0.0.1:' + server.address().port
  return server
}

if (process.argv[1] === import.meta.filename) {
  if (!existsSync(join(build, 'index.mjs'))) throw Error('Run ./node_modules/.bin/kkwari build first')
  const server = await serve()
  console.log('Print bench on http://127.0.0.1:' + server.address().port + '/')
}
