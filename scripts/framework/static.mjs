// Serve only the built static files during a browser comparison.
import { once } from 'node:events'
import { readdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join } from 'node:path'

export async function serve(dist) {
  const mime = { '.html': 'text/html', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.css': 'text/css' }
  const files = new Map()
  for (const file of readdirSync(dist, { recursive: true })) {
    const type = mime[extname(file)]
    if (type) files.set('/' + file, { type, path: join(dist, file) })
  }
  const server = createServer((req, res) => {
    const file = files.get(req.url)
    if (!file || req.method !== 'GET') return res.writeHead(404).end()
    res.writeHead(200, { 'Content-Type': file.type, 'Cache-Control': 'no-store' }).end(readFileSync(file.path))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    origin: 'http://127.0.0.1:' + server.address().port, files,
    close: () => new Promise(resolve => server.close(resolve)),
  }
}

// Observe commands crossing the real Worker boundary, including hidden retries.
export async function observeCommands(page) {
  const [worker] = page.workers()
  const calls = await worker.evaluateHandle(() => {
    const log = []
    self.addEventListener('message', ({ data }) => {
      if (typeof data.bytes !== 'string') return
      const { action, input } = JSON.parse(data.bytes)
      log.push({ action, input })
    })
    return log
  })
  return () => calls.jsonValue()
}
