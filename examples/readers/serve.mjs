// Development-only preview. Serve only the bundled reader, never files from
// an arbitrary path. Interactive mode receives an explicitly bound view
// transport. It has no route to raw engine events or API responses.
import { createServer } from 'node:http'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { basename, extname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { trustedUrl } from '../../publication/values.mjs'
import { subscriptions } from '../../server/subscriptions.mjs'

const dir = fileURLToPath(new URL('.', import.meta.url))
export async function readers(documentUrl = 'http://127.0.0.1:4180/print/', port = 0, bridge) {
  const page = trustedUrl(documentUrl)
  if (page.pathname !== '/print/') throw Error('Supply the canonical /print/ URL')
  const client = await build({
    entryPoints: [dir + 'reader.mjs'],
    outdir: dir,
    write: false,
    format: 'esm',
    jsx: 'automatic',
    bundle: true,
    splitting: true,
    minify: true,
    platform: 'browser',
    target: 'es2022',
    define: {
      'process.env.NODE_ENV': '"production"',
      __VUE_OPTIONS_API__: 'false',
      __VUE_PROD_DEVTOOLS__: 'false',
      __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
      KKWARI_REMOTE: JSON.stringify(Boolean(bridge)),
      KKWARI_DOCUMENT_URL: JSON.stringify(page.href),
    },
  })
  const files = new Map(client.outputFiles.map((file) => ['/' + basename(file.path), file.contents]))
  files.set('/', readFileSync(dir + 'index.html'))
  if (bridge) files.set('/print.webp', readFileSync(dir + '../../web/media/print-small.webp'))
  files.set('/layers.svg', readFileSync(dir + '../../web/layers.svg'))
  files.set('/page.css', readFileSync(dir + '../../publication/render/page.css'))
  files.set('/reader.css', readFileSync(dir + 'reader.css'))
  const types = {
    '.webp': 'image/webp',
    '.js': 'text/javascript',
    '.svg': 'image/svg+xml',
    '.css': 'text/css',
    '': 'text/html',
  }
  const server = createServer((req, res) => {
    res.setHeader('X-Robots-Tag', 'noindex')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader(
      'Content-Security-Policy',
      `default-src 'none'; base-uri 'none'; img-src 'self' ${page.origin}; style-src 'self'; script-src 'self'; connect-src 'self' ${page.origin}${bridge ? ' ' + url.replace('http:', 'ws:') : ''}; form-action 'self'; frame-ancestors 'none'`,
    )
    if (bridge && req.url.startsWith('/view/')) return bridge.handle(req, res, url)
    if (
      req.headers.host !== new URL(url).host ||
      !files.has(req.url) ||
      !['GET', 'HEAD'].includes(req.method)
    ) {
      res.writeHead(404)
      return res.end()
    }
    res.setHeader('Content-Type', types[extname(req.url)] + '; charset=utf-8')
    res.end(req.method === 'HEAD' ? undefined : files.get(req.url))
  })
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port
  if (bridge) subscriptions(server, new Map([['/view/events', bridge]]), () => url)
  return {
    url,
    async close() {
      await bridge?.close()
      await new Promise((resolve) => server.close(resolve))
    },
  }
}
if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const app = await readers(process.argv[2], Number(process.env.PORT ?? 4184))
  console.log('kkwari · React / Vue  ' + app.url + '/')
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, app.close)
}
