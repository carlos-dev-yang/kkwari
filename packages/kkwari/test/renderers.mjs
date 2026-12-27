// Exercise the repository, package and integration guides, then switch
// renderers and remove every subscriber without replacing the app.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync, readdirSync, realpathSync } from 'node:fs'
import { createServer } from 'node:http'
import { basename, join, relative, resolve, sep } from 'node:path'
import { build } from 'esbuild'
import { setTimeout as delay } from 'node:timers/promises'
import { checkCounter } from '../../../examples/renderers/test/browser.mjs'
import { launch } from '../../../scripts/browser.mjs'
import { block, blocks } from '../../../scripts/framework/guides.mjs'

const repo = resolve(import.meta.dirname, '../../..')
const project = realpathSync(process.argv[2])
const meter = realpathSync(process.argv[3])
const installed = join(project, 'node_modules/kkwari')
const read = (path) => readFileSync(path, 'utf8')
const routes = new Map()
const html = (name, body) => routes.set(name, ['text/html; charset=utf-8', body])
const js = (name, source) => routes.set(name, ['text/javascript; charset=utf-8', source])
const guides = []
const reads = []

function watchExample(path) {
  const items = blocks(path).filter(({ language, source }) =>
    language === 'js' && source.includes('startKkwari(') && source.includes('.watch('))
  assert.equal(items.length, 1, path)
  return items[0].source
}

for (const [name, tag] of [
  ['README.md', 'en'],
  ['README.ko.md', 'ko'],
]) {
  const paths = ['/guide-' + tag, '/installed-' + tag]
  guides.push(...paths)
  html(paths[0], block(join(repo, name), 'html', 'startKkwari'))
  js('/main-' + tag + '.mjs', watchExample(join(installed, name)))
  const markup = block(join(installed, name), 'html', 'id="reset"')
  assert.ok(markup.includes('src="./main.mjs"'), name)
  html(paths[1], markup.replace('src="./main.mjs"', 'src="/main-' + tag + '.mjs"'))
  const path = '/stock/guide-' + tag
  guides.push(path)
  js(path + '.mjs', watchExample(join(repo, 'docs/framework', name)))
  html(
    path,
    '<!doctype html><button disabled>Read</button><output></output><script type=module src="' +
      path +
      '.mjs"></script>',
  )
}
for (const [prefix, folder] of [
  ['', meter],
  ['/stock', join(project, 'dist/kkwari')],
]) {
  for (const item of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!item.isFile()) continue
    const path = join(item.parentPath, item.name)
    const url = prefix + '/kkwari/' + relative(folder, path).split(sep).join('/')
    if (item.name.endsWith('.mjs')) js(url, readFileSync(path))
    if (item.name === 'engine.wasm') routes.set(url, ['application/wasm', readFileSync(path)])
  }
}

const sample = join(project, 'renderers')
const bundle = await build({
  entryPoints: { app: 'renderers/app.mjs', wrong: 'wrong-count/app.mjs' },
  outdir: 'bundled',
  outExtension: { '.js': '.mjs' },
  minify: true,
  absWorkingDir: project,
  write: false,
  metafile: true,
  // The peer implementations come from the test driver. kkwari/* must
  // resolve in the installed consumer, including the public exports map.
  nodePaths: [join(repo, 'node_modules')],
  external: ['./kkwari/index.mjs'],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  define: {
    'process.env.NODE_ENV': '"production"',
    __VUE_OPTIONS_API__: 'false',
    __VUE_PROD_DEVTOOLS__: 'false',
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
  },
})
const inputs = Object.keys(bundle.metafile.inputs).map((path) => resolve(project, path))
for (const file of ['adapters/react.mjs', 'adapters/vue.mjs'])
  assert.ok(inputs.includes(join(installed, file)), file)
for (const file of bundle.outputFiles) js('/' + basename(file.path), file.contents)
routes.set('/style.css', ['text/css', read(join(sample, 'style.css'))])
const pageSource = read(join(sample, 'index.html'))
html('/peers', pageSource)
html('/wrong', pageSource.replace('./app.mjs', './wrong.mjs'))

const engines = (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')
assert.ok(
  engines.length && engines.every((n) => ['chromium', 'webkit', 'firefox'].includes(n)),
)
const errors = []
let downloads = 0
const server = createServer(async (req, res) => {
  if (req.url === '/favicon.ico') return res.writeHead(204).end()
  if (req.url === '/api/effect' && req.method === 'POST') {
    let body = ''
    for await (const chunk of req) body += chunk
    reads.push(body)
    return res
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ kind: 'fact', api: 1, data: { itemId: 'ink', available: 42 } }))
  }
  const asset = routes.get(req.url)
  if (!asset || req.method !== 'GET') {
    errors.push([req.method, req.url])
    return res.writeHead(404).end()
  }
  if (req.url.endsWith('.wasm')) {
    downloads++
    await delay(130)
  }
  res.writeHead(200, { 'content-type': asset[0], 'cache-control': 'no-store' })
  res.end(asset[1])
})
server.on('upgrade', (req, socket) => {
  errors.push(['upgrade', req.url])
  socket.destroy()
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
try {
  for (const engine of engines) {
    const beforeReads = reads.length
    const browser = await launch(engine)
    try {
      const page = await browser.newPage({ locale: 'ko-KR' })
      page.setDefaultTimeout(8500)
      const log = []
      page.on('pageerror', error => log.push(error.message))
      page.on('console', event => {
        if (['error', 'warning'].includes(event.type())) log.push(event.text())
      })
      async function observe(read, expected) {
        const until = performance.now() + 8000
        let actual
        do {
          actual = await page.evaluate(read)
          if (JSON.stringify(actual) === JSON.stringify(expected)) return
          await delay(32)
        } while (performance.now() < until)
        const state = await page.evaluate(() => [
          location.pathname,
          document.querySelector('button')?.disabled,
          typeof document.querySelector('button')?.onclick,
          document.body.innerText.slice(0, 90),
        ])
        assert.deepEqual(actual, expected, JSON.stringify({ engine, state, errors, log }))
      }
      for (const path of guides) {
        const before = downloads
        const stock = path.startsWith('/stock/')
        const sent = reads.length
        await page.goto(origin + path)
        // A hidden Reset button already matches :enabled while the Worker is loading.
        await page.waitForFunction(() => document.querySelector('button')?.disabled === false)
        assert.equal(await page.evaluate(() => typeof document.querySelector('button').onclick), 'function', path)
        if (!stock) assert.equal(await page.evaluate(() => document.querySelector('#reset')?.hidden), true, path)
        for (const expected of stock ? ['42'] : ['1', '2']) {
          await page.locator('button').first().click()
          await observe(() => document.querySelector('output').value, expected)
        }
        if (!stock) {
          assert.equal(await page.evaluate(() => document.querySelector('#reset').hidden), false, path)
          assert.equal(await page.evaluate(() => document.querySelector('#reset').textContent),
            path.endsWith('-ko') ? '초기화' : 'Reset')
          await page.locator('#reset').click()
          await observe(() => document.querySelector('output').value, '0')
          assert.equal(await page.evaluate(() => document.querySelector('#reset').hidden), false, path)
        }
        assert.deepEqual(
          reads.slice(sent).map((body) => JSON.parse(body)),
          stock ? [{ action: 'stock.read', input: { itemId: 'ink' } }] : [],
        )
        assert.equal(downloads - before, 1, path)
        assert.deepEqual(errors, [])
        assert.deepEqual(log, [])
      }
      const before = downloads
      await page.goto(origin + '/peers')
      const counter = { run: fn => page.evaluate(fn), click: selector => page.locator(selector).click() }
      await checkCounter(counter)
      assert.equal(downloads - before, 1)
      const wrong = downloads
      await page.goto(origin + '/wrong')
      const expectedFault = {
        step: 'React add',
        layer: 'DOM',
        expected: { text: '1', add: true },
        actual: { text: '2', add: true },
        controller: { rows: [{ meterCount: 1 }], actions: ['meter.add', 'meter.clear'], busy: false },
      }
      const caught = await checkCounter(counter).catch(error => {
        if (!error.diff) throw error
        return error.diff
      })
      assert.deepEqual(caught, expectedFault)
      assert.equal(downloads - wrong, 1)
      assert.equal(reads.length - beforeReads, 2)
      assert.deepEqual(errors, [])
      assert.deepEqual(log, [])
      console.log(
        JSON.stringify({
          ok: true,
          engine,
          version: browser.version(),
          guides: guides.length,
          views: ['React', 'Vue', 'DOM'],
          values: [1, 2, 3, 4, 5, 0],
          stale: 'STALE_VIEW',
          detached: 0,
          workerWasmDownloads: wrong - before,
          caught,
        }),
      )
    } finally {
      await browser.close()
    }
  }
} finally {
  server.closeAllConnections()
  server.close()
}
