// Capture when the requested data is present and a subsequent render
// opportunity has elapsed. Not a lab simulation of internet or mobile speed.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { launch } from '../../scripts/browser.mjs'
import { machine, distribution } from '../../scripts/stats.mjs'
import { root } from '../../node/paths.mjs'
import { fingerprint } from '../../scripts/client/fingerprint.mjs'
import { site, names, desktop } from './support.mjs'
import { cases } from './expect.mjs'
const trials = Number(process.env.KKWARI_REPEATS ?? 10)
const reuseProcess = process.argv.includes('--reuse-browser')
assert.ok(Number.isSafeInteger(trials) && trials >= 1 && trials <= 50)
const results = []
const product = fingerprint(root)
const app = await site()
const assets = join(app.dir, 'site', 'engine')
const compressed = Object.fromEntries(
  readdirSync(assets)
    .filter((f) => f.endsWith('.wasm.gz'))
    .map((f) => [f.split('-')[0], readFileSync(join(assets, f)).length]),
)
async function start(context, key, trial, phase) {
  const page = await context.newPage()
  const offset = app.logs().length
  const errors = []
  page.on('requestfailed', (request) => {
    errors.push([new URL(request.url()).pathname, request.failure()?.errorText])
  })
  page.on('pageerror', (error) => errors.push(error.message.slice(0, 180)))
  const selectors = {
    room: ['[data-part=shop] [data-total]', '[data-part=feed] article', '[data-part=live] [data-metric]'],
    shop: ['main[data-revision] [data-total]'],
    shared: ['#equal[data-match=true]', '#dom .details'],
  }
  await page.addInitScript((required) => {
    const observe = new MutationObserver(() => {
      if (!required.every((x) => document.querySelector(x))) return
      observe.disconnect()
      const dom = performance.now()
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          globalThis.kkwariRendering = { dom, raf: performance.now() }
        }),
      )
    })
    observe.observe(document, { childList: true, attributes: true, subtree: true })
  }, selectors[key])
  try {
    await page.goto(app.origins.seoyun + '/' + key, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => globalThis.kkwariRendering !== undefined, undefined, { timeout: 10000 })
  } catch (error) {
    const client = context.browser()
    const observed = app
      .logs()
      .slice(offset)
      .map(({ kind, path, status }) => [kind, path, status])
    console.error(
      JSON.stringify({
        browser: client.browserType().name(),
        version: client.version(),
        key,
        trial,
        phase,
        location: page.url(),
        observed,
        errors,
      }),
    )
    throw error
  }
  const record = await page.evaluate(() => ({
    ...globalThis.kkwariRendering,
    modules: performance
      .getEntriesByType('mark')
      .filter((m) => m.name.startsWith('kkwari.compile.'))
      .map((m) => m.detail),
    initMs: performance
      .getEntriesByType('mark')
      .filter((m) => m.name.startsWith('kkwari.instance.'))
      .reduce((s, m) => s + m.detail.initMs, 0),
  }))
  if (phase !== 'cold') await page.close()
  const rows = app.logs().slice(offset)
  const modules = record.modules.map((m) => m.id).sort()
  assert.deepEqual(modules, cases[key])
  const files = rows.filter((x) => x.path.endsWith('.wasm'))
  const bytes = modules.reduce((n, id) => n + compressed[id], 0)
  return {
    ...record,
    wasmGET: files.length,
    wasmBodyBytes: files.reduce((n, x) => n + x.bytes, 0),
    assetBodyBytes: rows.filter((x) => !x.path.startsWith('/v1/')).reduce((s, x) => s + x.bytes, 0),
    notModified: files.filter((x) => x.status === 304).length,
    totalGET: rows.filter((x) => x.kind === 'GET').length,
    wasmBytes: bytes,
    compileStreamMax: Math.max(...record.modules.map((m) => m.readyMs)),
    wasmTransfer: record.modules.every((m) => m.wire !== null)
      ? record.modules.reduce((n, m) => n + m.wire, 0)
      : null,
    modules: record.modules.map(({ tab, ...rest }) => rest),
  }
}
function report(readings) {
  return {
    ...Object.fromEntries(
      [
        'wasmGET',
        'wasmBodyBytes',
        'assetBodyBytes',
        'notModified',
        'totalGET',
        'dom',
        'raf',
        'compileStreamMax',
        'initMs',
        'wasmTransfer',
      ].map((k) => [k, readings.some((x) => x[k] === null) ? null : distribution(readings.map((x) => x[k]))]),
    ),
    readings,
  }
}
try {
  for (const name of names) {
    const shared = reuseProcess ? await launch(name) : null
    try {
      for (const key of ['room', 'shop', 'shared']) {
        const browser = shared ?? (await launch(name))
        try {
          const startCold = [],
            repeat = [],
            nextTab = []
          for (let i = 0; i < trials; i++) {
            const context = await browser.newContext({ locale: 'ko-KR', viewport: desktop })
            try {
              const a = await start(context, key, i + 1, 'cold')
              assert.equal(a.wasmGET, cases[key].length)
              assert.equal(a.wasmBodyBytes, a.wasmBytes, 'Go sent the measured precompressed body')
              startCold.push(a)
              nextTab.push(await start(context, key, i + 1, 'live'))
              await Promise.all(context.pages().map((p) => p.close()))
              repeat.push(await start(context, key, i + 1, 'warm'))
            } finally {
              await context.close()
            }
          }
          const cold = report(startCold),
            warm = report(repeat),
            live = report(nextTab)
          results.push({ name, version: browser.version(), key, cold, warm, live })
          console.error(
            name,
            key,
            'cold ms',
            cold.raf.p50,
            'new tab ms',
            live.raf.p50,
            'reopen ms',
            warm.raf.p50,
            'GET',
            cold.wasmGET.p50,
            live.wasmGET.p50,
            warm.wasmGET.p50,
            'body',
            live.wasmBodyBytes.p50,
            warm.wasmBodyBytes.p50,
            'gzip',
            startCold[0].wasmBytes,
          )
        } finally {
          if (!shared) await browser.close()
        }
      }
    } finally {
      await shared?.close()
    }
  }
  assert.deepEqual(fingerprint(root), product, 'Product changed during startup measurements')
  console.log(
    JSON.stringify(
      {
        ok: true,
        created: new Date(),
        machine: machine(),
        product,
        trials,
        method:
          '127.0.0.1, private Go process, 1536x1024, ' +
          (reuseProcess ? 'one browser for all routes' : 'fresh browser per route') +
          ', fresh context (cold), second tab with first still open (live), close both then open a tab in the same browser context (warm). DOM readiness and two requestAnimationFrame callbacks. Wasm GETs include revalidation. Body bytes are recorded by Go excluding response headers after compression. A zero Worker ResourceTiming transfer may mean that browser measurement is unavailable. wasmTransfer includes browser-estimated response headers if available. compileStreamMax includes network and overlaps parallel module requests. initMs sums instance constructors only.',
        compressed,
        results,
      },
      null,
      2,
    ),
  )
} finally {
  await app.close()
}
