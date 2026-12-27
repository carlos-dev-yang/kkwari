// Optional. Run on two *built* examples, without instrumenting the SDK or UI.
// Serve a fixed set of uncompressed public files. No API is available here.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { readdirSync, readFileSync, realpathSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, relative } from 'node:path'
import { chromium } from 'playwright'

const [print, shared, ...rest] = process.argv.slice(2)
assert.ok(
  print && shared && !rest.length,
  'Pass the two application directories, Print bench then Shared counter',
)
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.mjs': 'text/javascript',
  '.wasm': 'application/wasm',
}
const runs = 10
const round = (n) => Math.round(n * 100) / 100
function median(values) {
  const sorted = values.toSorted((a, b) => a - b)
  return round((sorted[runs / 2 - 1] + sorted[runs / 2]) / 2)
}

function assets(root, sdk) {
  const files = new Map()
  function add(name, file) {
    assert.equal(realpathSync(file), file, 'Use a regular sample build')
    files.set(name, { type: types[extname(file)], body: readFileSync(file) })
  }
  add('/', join(root, 'index.html'))
  for (const file of ['style.css', 'app.mjs']) add('/' + file, join(root, file))
  for (const part of ['', 'runtime', 'adapters']) {
    const folder = join(sdk, part)
    assert.equal(realpathSync(folder), folder)
    for (const item of readdirSync(folder, { withFileTypes: true })) {
      if (!item.isFile() || !/^(?:[a-z-]+\.mjs|engine\.wasm)$/.test(item.name)) continue
      const file = join(folder, item.name)
      add('/' + relative(root, file), file)
    }
  }
  return files
}

// Count from navigation start through two frames after the primary controls enable.
function ready(counter) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('UI did not become ready')), 7000)
    function check() {
      const enabled = counter
        ? document.querySelectorAll('#react button:enabled,#vue button:enabled,#dom button:enabled')
            .length === 3
        : document.querySelector('#sheet:not([hidden]) #add:enabled') &&
          document.querySelector('#check:enabled')
      if (!enabled) return requestAnimationFrame(check)
      clearTimeout(timer)
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now())))
    }
    requestAnimationFrame(check)
  })
}

function click(counter) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Local action failed')), 3500)
    const start = performance.now()
    const observer = new MutationObserver(() => {
      const outputs = [
        ...document.querySelectorAll(counter ? '#react output,#vue output,#dom output' : '#total'),
      ]
      if (outputs.length !== (counter ? 3 : 1) || !outputs.every((el) => el.textContent === '1')) return
      observer.disconnect()
      clearTimeout(timer)
      resolve(performance.now() - start)
    })
    observer.observe(document.body, { subtree: true, childList: true, characterData: true })
    document.querySelector(counter ? '#dom button' : '#add').click()
  })
}

async function sample(browser, project, counter) {
  const root = realpathSync(project)
  const sdk = join(root, 'dist/kkwari')
  const files = assets(counter ? join(root, 'dist') : root, sdk)
  const rows = [],
    errors = []
  const wasm = readFileSync(join(sdk, 'engine.wasm'))
  let requests = 0,
    bytes = 0
  const server = createServer((req, res) => {
    const asset = files.get(req.url)
    requests++
    if (!asset || req.method !== 'GET' || req.headers.host !== serverHost) {
      errors.push(req.method + ' ' + req.url)
      return res.writeHead(404).end()
    }
    bytes += asset.body.length
    res.writeHead(200, { 'content-type': asset.type, 'cache-control': 'no-store' }).end(asset.body)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const serverHost = '127.0.0.1:' + server.address().port
  const origin = 'http://' + serverHost
  try {
    for (let i = 0; i < runs; i++) {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 820 },
        serviceWorkers: 'block',
      })
      requests = bytes = 0
      try {
        const page = await context.newPage()
        let routed = 0
        page.on('pageerror', (e) => errors.push(e.message))
        page.on('websocket', (w) => errors.push(w.url()))
        await context.route('**/*', (route) => {
          routed++
          if (new URL(route.request().url()).origin === origin) return route.continue()
          errors.push('Unexpected origin')
          return route.abort()
        })
        await page.goto(origin, { waitUntil: 'commit' })
        const readyMs = round(await page.evaluate(ready, counter))
        const workers = page.workers()
        assert.equal(workers.length, 1)
        const downloads = await workers[0].evaluate(() =>
          performance
            .getEntriesByType('resource')
            .filter((entry) => entry.name.endsWith('.wasm'))
            .map((entry) => ({ ms: entry.duration, bytes: entry.decodedBodySize })),
        )
        assert.equal(downloads.length, 1)
        assert.equal(downloads[0].bytes, wasm.length)
        const before = requests
        const beforeRoutes = routed
        const localMs = round(await page.evaluate(click, counter))
        await page.evaluate(
          () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
        )
        assert.equal(requests, before, 'Unexpected server request during a local transition')
        assert.equal(routed, beforeRoutes, 'Unexpected request from a local transition')
        rows.push({
          readyMs,
          localMs,
          requests,
          bytes,
          wasmMs: round(downloads[0].ms),
          localRequests: requests - before,
        })
      } finally {
        await context.close()
      }
    }
  } finally {
    server.closeAllConnections()
    server.close()
  }
  assert.deepEqual(errors, [])
  const summary = Object.fromEntries(
    Object.keys(rows[0]).map((key) => [key, median(rows.map((r) => r[key]))]),
  )
  return {
    wasmSha256: createHash('sha256').update(wasm).digest('hex'),
    wasmBytes: wasm.length,
    summary,
    rows,
  }
}

const browser = await chromium.launch()
try {
  const report = {
    engine: 'Chromium',
    version: browser.version(),
    platform: process.platform,
    arch: process.arch,
    contextsPerApp: runs,
    method:
      'Uncompressed loopback HTTP, no-store, Playwright request interception, 1280x820. Action readiness plus two frames. Local click to mutation of all live views. Body bytes exclude headers.',
    printBench: await sample(browser, print, false),
    sharedCounter: await sample(browser, shared, true),
  }
  console.log(JSON.stringify(report, null, 2))
} finally {
  await browser.close()
}
