import { readFileSync } from 'node:fs'
import { join, basename } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { streamBundle } from '../../scripts/stream-client.mjs'
import { root } from '../../node/paths.mjs'

export async function galleryAssets(pkg) {
  const files = new Map()
  const media = join(root, 'examples/folio')
  function add(name, body, type = 'text/javascript; charset=utf-8') {
    files.set(name, { body, type, compressed: type.startsWith('image/') ? null : gzipSync(body) })
  }
  const assets = await build({
    absWorkingDir: join(root, 'examples/gallery'),
    entryPoints: ['vote.jsx', 'host.mjs', 'wall.mjs', 'gallery-worker.mjs'],
    external: ['/engine/*', '/assets/kkwari.mjs'],
    bundle: true,
    conditions: ['kkwari-host'],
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
  for (const file of assets.outputFiles) add('/assets/' + basename(file.path), file.contents)
  for (const name of ['people', 'prints'])
    add('/media/' + name + '.webp', readFileSync(join(media, 'media', name + '.webp')), 'image/webp')
  add('/layers.svg', readFileSync(join(media, 'layers.svg')), 'image/svg+xml')
  add('/assets/site.css', readFileSync(join(root, 'examples/gallery/site.css')), 'text/css; charset=utf-8')
  if (pkg) {
    if (!pkg.ok || pkg.module !== 'gallery' || !/^dist\/packages\/gallery\/[a-f0-9]{16}$/.test(pkg.dir))
      throw Error('Unverified gallery package')
    for (const name of Object.keys(pkg.sizes)) {
      if (!/^[a-z]+\.mjs$/.test(name) && name !== 'engine.wasm') continue
      add(
        '/engine/' + name,
        readFileSync(join(root, pkg.dir, name)),
        name.endsWith('.wasm') ? 'application/wasm' : undefined,
      )
    }
  }
  return function serve(path, req, res) {
    const file = files.get(path)
    if (!file) return false
    res.setHeader('Content-Type', file.type)
    if (file.compressed) res.setHeader('Vary', 'Accept-Encoding')
    if (file.compressed && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) {
      res.setHeader('Content-Encoding', 'gzip')
      res.end(file.compressed)
    } else res.end(file.body)
    return true
  }
}
