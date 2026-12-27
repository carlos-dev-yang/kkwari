// Real HTTP on loopback. Include both the main page and Worker resources.
// Timing starts at navigation. Do not include launching Chromium or creating
// the new context. This is an endpoint-specific readiness probe, not LCP.
import assert from 'node:assert/strict'
import { launch } from './browser.mjs'
import { start } from '../server/main.mjs'
import { machine, distribution, round } from './stats.mjs'
import { readFileSync } from 'node:fs'

const N = Number(process.env.KKWARI_SAMPLES ?? 20)
assert.ok(Number.isInteger(N) && N >= 1 && N <= 100)
const server = await start(0)
const browser = await launch('chromium')
const report = {
  machine: machine(),
  browser: browser.version(),
  date: new Date(),
  release: readFileSync('dist/release', 'utf8').trim(),
  unit: 'ms',
  samples: N,
  method:
    'Chromium headless, fresh context on each navigation, 1280x720, loopback, default CPU/network. Navigation to first enabled business action (rAF poll). Encoded static bodies from the HTTP Content-Length header include Worker scripts. Excludes request headers, APIs and event stream.',
  pages: {},
}

const variants = [
  ['wasmLab', '/', false],
  ['nativeLab', '/?mode=native', false],
  ['plain', '/plain.html', true],
]
const runs = new Map(variants.map(([name]) => [name, []]))
async function one([name, path, plain]) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'ko-KR' })
  const page = await context.newPage()
  const sizes = new Map()
  const errors = []
  context.on('response', (r) => {
    const url = new URL(r.url())
    if (!r.ok()) errors.push([url.pathname, r.status()])
    if (r.request().method() !== 'GET') return
    const size = Number(r.headers()['content-length'])
    sizes.set(url.pathname, { bytes: size, encoding: r.headers()['content-encoding'] ?? 'identity' })
  })
  page.on('pageerror', (e) => errors.push(e.message))
  try {
    await page.goto(server.url + path, { waitUntil: 'commit', timeout: 10000 })
    const ready = await page.waitForFunction(
      (plain) =>
        plain
          ? document.querySelector('output')?.value === 'ready' && document.querySelector('nav button')
          : document.querySelector('#hint[data-phase=ready]') &&
            document.querySelector('#primary:enabled') &&
            document.querySelector('#compare:enabled'),
      plain,
      { timeout: 8000 },
    )
    const ms = round(await page.evaluate(() => performance.now()))
    await ready.dispose()
    await page.waitForLoadState('load')
    await page.evaluate(() => Promise.all([...document.images].map((img) => img.decode())))
    assert.deepEqual(errors, [])
    assert.ok([...sizes.values()].every((x) => x.bytes > 0))
    const matching = (regex) => [...sizes].filter(([k]) => regex.test(k)).reduce((n, [, v]) => n + v.bytes, 0)
    const js = matching(/\.mjs$/)
    const wasm = matching(/\.wasm$/)
    const total = matching(/./)
    assert.ok(js > 0)
    assert.equal(wasm > 0, name !== 'nativeLab')
    if (!report.pages[name])
      report.pages[name] = { encodedBytes: { js, wasm, total }, static: Object.fromEntries(sizes) }
    assert.deepEqual(report.pages[name].encodedBytes, { js, wasm, total })
    runs.get(name).push(ms)
  } finally {
    await context.close()
  }
}
try {
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < variants.length; j++) await one(variants[(i + j) % variants.length])
  }
  for (const [name, samples] of runs) {
    Object.assign(report.pages[name], { ready: distribution(samples), samples })
    console.error(
      name,
      JSON.stringify(report.pages[name].ready),
      JSON.stringify(report.pages[name].encodedBytes),
    )
  }
  console.log(JSON.stringify(report, null, 2))
} finally {
  await browser.close()
  await server.close()
}
