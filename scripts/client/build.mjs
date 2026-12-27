// The shipping tree has two entries: public assets and the Go executable.
// Compilers and Node are build tools only. No native Rust executable is run.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  statSync,
} from 'node:fs'
import { join, dirname, relative } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { parse } from 'parse5'
import { root } from '../../node/paths.mjs'
import { buildModules, modules } from './wasm.mjs'
import { pages, room } from '../../client/registration.mjs'
import { roomSlots, verifySession } from './registration.mjs'
import { checkBoundary } from './boundary.mjs'
import { discardBuild, installBuild } from './install.mjs'
import { verifyCompiledTypes, verifyTypes } from './types.mjs'

const started = performance.now()
verifyTypes()
const now = () => Math.round(performance.now() - started)
const dest = join(root, 'dist', 'client')
mkdirSync(dirname(dest), { recursive: true })
const work = mkdtempSync(join(root, 'dist', '.client-'))
const out = join(work, 'site')
const all = [],
  bundles = {},
  cases = []
const data = (p) => readFileSync(join(root, p))
const sheet =
  '#network:not([hidden]){text-align:center;padding:10px 16px;color:#593600;background:#fff3d2;font:600 15px/1.45 system-ui,sans-serif} '
function write(key, source) {
  const path = join(out, key)
  const body = Buffer.from(source)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, body)
  all.push(key)
  if (!key.endsWith('.webp') && body.length > 350) {
    const zipped = gzipSync(body, { level: 6 })
    if (zipped.length < body.length) writeFileSync(path + '.gz', zipped)
  }
}
const folio = [...roomSlots, 'room']
function html(page, title) {
  const css =
    page === 'room' ? ['base', ...folio] : folio.includes(page) ? ['base', page] : ['site']
  return `<!doctype html>
<html lang="ko"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><meta name="referrer" content="same-origin">
<title>${title} · Folio</title><link rel="icon" href="/layers.svg">
${css.map((name) => '<link rel="stylesheet" href="/assets/' + name + '.css">').join('')}
<link rel="stylesheet" href="/assets/monitor.css">
<script type="module" src="/assets/app.js"></script></head>
<body><div id="network" hidden role="status"></div>
<div id="app" data-screen="${page}"><main><h1>${title}</h1><p role="status">연결하고 있습니다.</p><noscript>이 작업에는 자바스크립트와 WebAssembly가 필요합니다.</noscript></main></div>
</body></html>`
}
// Match what the browser actually starts. A comment or an unrelated node
// with the expected data-screen must not hide a misrouted custom template.
function checkScreen(content, slot, label) {
  const nodes = [parse(content)]
  for (const node of nodes) nodes.push(...(node.childNodes ?? []))
  const attr = (node, key) => node.attrs?.find((a) => a.name === key)?.value
  const apps = nodes.filter((n) => attr(n, 'id') === 'app')
  const titles = nodes.filter((n) => n.tagName === 'title')
  const scripts = nodes.filter((n) => n.tagName === 'script')
  if (apps.length !== 1 || attr(apps[0], 'data-screen') !== slot ||
      titles.length !== 1 || !titles[0].childNodes[0]?.value?.startsWith(label + ' · ') ||
      scripts.length !== 1 || attr(scripts[0], 'src') !== '/assets/app.js' || attr(scripts[0], 'type') !== 'module')
    throw Error('INVALID_SCREEN ' + slot + '.html — check #app[data-screen], title and /assets/app.js against client/registration.mjs')
}
async function go() {
  const before = now()
  await promisify(execFile)(
    'go',
    ['build', '-trimpath', '-buildvcs=false', '-ldflags=-s -w', '-o', join(work, 'folio'), '.'],
    { cwd: join(root, 'backend/folio'), env: { ...process.env, CGO_ENABLED: '0' } },
  )
  return { ms: now() - before, bytes: statSync(join(work, 'folio')).size }
}
async function web() {
  const before = now()
  const { units, buildMs: cargoMs, compiled } = await buildModules()
  verifyCompiledTypes(units.map((unit) => unit.catalog), modules)
  for (const { bytes, binding, stats, catalog } of units) {
    verifySession(binding, catalog)
    const { id } = binding
    const sum = createHash('sha256').update(bytes).digest()
    const hash = sum.toString('hex').slice(0, 16)
    const file = 'engine/' + id + '-' + hash + '.wasm'
    write(file, bytes)
    bundles[id] = { file: '/' + file, digest: sum.toString('base64'), binding }
    cases.push({ ...stats, compressed: statSync(join(out, file + '.gz')).size, hash })
  }
  const rustMs = now() - before
  const uiStart = now()
  // Ship the worker as a single file. Chromium and WebKit can consult
  // different worker-src policies for its import graph. Neither document
  // nor worker needs a wildcard list of executable worker entries.
  const bundle = (entryPoints, splitting, release) =>
    build({
      absWorkingDir: root,
      entryPoints,
      bundle: true,
      // The installed npm tree is reused by symlink in disposable builds.
      // Derive chunk names from its logical path in both environments.
      preserveSymlinks: true,
      format: 'esm',
      target: 'es2022',
      jsx: 'automatic',
      minify: true,
      splitting,
      outdir: join(out, 'assets'),
      write: false,
      metafile: true,
      legalComments: 'none',
      define: {
        'process.env.NODE_ENV': '"production"',
        KKWARI_CLIENT_RELEASE: JSON.stringify(release),
        KKWARI_RECOVERIES: JSON.stringify(Object.values(bundles).flatMap((b) => b.binding.recoveries)),
      },
      plugins: [
        {
          name: 'features',
          setup(ctx) {
            ctx.onResolve({ filter: /^kkwari:modules$/ }, () => ({ path: 'modules', namespace: 'kkwari' }))
            ctx.onLoad({ filter: /.*/, namespace: 'kkwari' }, () => ({
              contents: JSON.stringify(bundles),
              loader: 'json',
            }))
          },
        },
      ],
    })
  // The Worker contains the Wasm digests, the compiled action contracts
  // and its own transport code. Bind the document to that exact build
  // in the existing handshake, without a manifest fetch or extra port.
  const marker = 'kkwari-worker-placeholder'
  const worker = await bundle({ worker: 'client/worker.mjs' }, false, marker)
  if (worker.outputFiles.length !== 1 || Object.values(worker.metafile.outputs).some((o) => o.imports.length))
    throw Error('The Worker must be a standalone script')
  const script = worker.outputFiles[0]
  if (!script.text.includes(marker)) throw Error('Missing Worker release identifier')
  const release = 'relay-worker/' + createHash('sha256').update(script.contents).digest('hex')
  const app = await bundle({ app: 'client/entry.mjs', kkwari: 'client/sdk.mjs' }, true, release)
  if (!app.outputFiles.some((f) => f.text.includes(release))) throw Error('Missing client release identifier')
  checkBoundary('app', app.metafile.inputs)
  checkBoundary('app', app.metafile.inputs, 'client/sdk.mjs')
  checkBoundary('worker', worker.metafile.inputs)
  for (const file of Object.keys({ ...app.metafile.inputs, ...worker.metafile.inputs })) {
    if (
      /^(?:node|server|scripts)\/|^examples\/host-interface|^adapters\/(?:browser-stream|worker-stream|remote-view|view-events)/.test(
        file,
      )
    )
      throw Error('Forbidden host dependency: ' + file)
  }
  for (const result of [...app.outputFiles, ...worker.outputFiles]) {
    if (/\/(?:view|facts)\/(?:stream|socket|intent|command)|gallery-worker\.js|Bearer /.test(result.text))
      throw Error('Unexpected fallback in ' + result.path)
    write(relative(out, result.path), result === script ? script.text.replaceAll(marker, release) : result.contents)
  }
  for (const { slot, title: label } of [...pages, { slot: 'room', title: room.title }]) {
    const title = label.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    const content = slot === 'shared' ? data('client/shared/index.html').toString('utf8') : html(slot, title)
    checkScreen(content, slot, label)
    write(slot + '.html', content)
  }
  for (const key of ['base', ...folio])
    write('assets/' + key + '.css', sheet + data('examples/folio/' + key + '.css'))
  write('assets/site.css', sheet + data('examples/gallery/site.css'))
  write('assets/monitor.css', data('client/monitor.css'))
  write('assets/product.css', data('backend/folio/publication/product.css'))
  write('assets/shared.css', sheet + data('client/shared/style.css'))
  write('layers.svg', data('examples/folio/layers.svg'))
  for (const image of ['prints', 'people', 'room'])
    write('media/' + image + '.webp', data('examples/folio/media/' + image + '.webp'))
  // Both paths resolve to the same SDK instance, including its document owner.
  write('assets/relay.js', "export * from './kkwari.js'\n")
  writeFileSync(join(out, 'files.json'), JSON.stringify(all.sort()))
  const metrics = { rustMs, cargoMs, compiled, uiMs: now() - uiStart, files: all.length, modules: cases }
  if (process.argv.includes('--review-inputs')) {
    // Report only dependencies that contributed bytes to an emitted module.
    // Do not ship local build paths, the dependency graph or notices in the app.
    const emitted = new Set()
    for (const { metafile } of [app, worker]) {
      for (const output of Object.values(metafile.outputs)) {
        for (const [file, input] of Object.entries(output.inputs)) {
          if (input.bytesInOutput && file.startsWith('node_modules/')) emitted.add(file)
        }
      }
    }
    metrics.reviewInputs = [...emitted].sort()
  }
  return metrics
}
const result = await Promise.allSettled([web(), go()])
let cleanupWarning
try {
  for (const r of result) if (r.status === 'rejected') throw r.reason
  // esbuild reopens the page list and the generated slots after Cargo.
  verifyTypes()
  if (result[0].value.reviewInputs) {
    const { shipped } = await import('./fingerprint.mjs')
    result[0].value.reviewProduct = shipped(work)
  }
  cleanupWarning = installBuild(work, dest)
} catch (error) {
  const leftovers = discardBuild(work)
  if (leftovers) console.warn('Could not remove rejected client build', leftovers)
  throw error
}
if (cleanupWarning) console.warn('Installed client. Could not remove previous build', cleanupWarning)
console.log(JSON.stringify({ ok: true, ms: now(), ...result[0].value, go: result[1].value, cleanupWarning }))
