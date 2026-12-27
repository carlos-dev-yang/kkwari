// Write only into the temporary copy that tests/client/support.mjs starts.
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'

const here = import.meta.dirname
const html = `<!doctype html>
<html lang="ko"><meta charset="utf-8"><title>주문 실험</title>
<main></main><script type="module" src="/assets/order.js"></script></html>`

export function checkTypes() {
  const files = readdirSync(here).filter(f => f.endsWith('.ts'))
  execFileSync(process.execPath, [
    fileURLToPath(import.meta.resolve('typescript/bin/tsc')),
    '--noEmit', '--strict', '--target', 'es2022', '--lib', 'es2022,dom',
    '--module', 'esnext', '--moduleResolution', 'bundler', '--allowImportingTsExtensions',
    ...files,
  ], { cwd: here, stdio: 'inherit' })
}

export async function bundle(id) {
  const bw = id === 'BW'
  const entries = { order: (bw ? 'b' : id.toLowerCase()) + '.jsx' }
  if (id !== 'C') entries.worker = bw ? 'bw-worker.ts' : 'http-worker.ts'
  const { outputFiles } = await build({
    absWorkingDir: here, entryPoints: entries, outdir: 'assets', write: false,
    bundle: true, minify: true, target: 'es2022', format: 'esm', jsx: 'automatic',
    legalComments: 'none', preserveSymlinks: true,
    define: { IN_WORKER: String(bw), 'process.env.NODE_ENV': '"production"' },
    external: ['/assets/kkwari.js'],
  })
  return dir => {
    const manifest = join(dir, 'site', 'files.json')
    const paths = new Set(JSON.parse(readFileSync(manifest)))
    function put(name, data) {
      const path = join(dir, 'site', name)
      paths.add(name)
      writeFileSync(path, data)
      // Match scripts/client/build.mjs, including the small-file threshold.
      const body = Buffer.from(data)
      const zipped = body.length > 350 && gzipSync(body, { level: 6 })
      if (zipped && zipped.length < body.length) writeFileSync(path + '.gz', zipped)
      else rmSync(path + '.gz', { force: true })
    }
    put('shop.html', html)
    for (const file of outputFiles) put(relative(here, file.path).split(sep).join('/'), file.contents)
    writeFileSync(manifest, JSON.stringify([...paths]))
  }
}
