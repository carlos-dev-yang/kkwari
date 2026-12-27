// Only the explicitly selected public files are available on the test origin.
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, sep } from 'node:path'
import { once } from 'node:events'

const types = {
  '.css': 'text/css', '.html': 'text/html', '.js': 'text/javascript',
  '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.webp': 'image/webp',
  '.zip': 'application/zip', '.tgz': 'application/gzip',
}

export async function serve(folder, files, { prefix = '/', effect, lookup } = {}) {
  const routes = new Map(files.map(file => [prefix + file.split(sep).join('/'), join(folder, file)]))
  const server = createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/api/effect' && effect) return effect(req, res)
    if (req.method === 'GET' && req.url === '/warehouse/available.json?sku=ink' && lookup) return lookup(req, res)
    const path = routes.get(req.url)
    if (!path || req.method !== 'GET') return res.writeHead(404).end()
    const mime = types[extname(path)] ?? 'application/octet-stream'
    return res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store' }).end(readFileSync(path))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    url: 'http://127.0.0.1:' + server.address().port + prefix,
    close() {
      server.closeAllConnections()
      server.close()
    },
  }
}
