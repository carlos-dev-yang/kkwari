// A real child process, file-backed SQLite, two server endpoints and no fake
// network responses. Use fresh browser contexts and alternate renderer order.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { start } from '../server/main.mjs'
import { spawnCatalogue } from '../server/catalogue.mjs'
import { launch } from './browser.mjs'
import { distribution, machine, round } from './stats.mjs'

const samples = Number(process.env.KKWARI_SAMPLES ?? 20)
assert.ok(Number.isInteger(samples) && samples > 0 && samples <= 100)
const dir = mkdtempSync(join(tmpdir(), 'kkwari-studio-perf-'))
const processDB = await spawnCatalogue({ file: join(dir, 'prices.sqlite') })
const server = await start(0, {
  studio: processDB.connection,
  lifecycle: { max: Math.max(256, samples * 4 + 1) },
})
const browser = await launch('chromium')
const report = {
  ok: false,
  date: new Date(),
  machine: machine(),
  browser: browser.version(),
  samples,
  unit: 'ms',
  method:
    'Real SQLite child over loopback. New Chromium context per sample. Navigation until renderer reports ready and a 19,060 KRW result is present. Form submit event until a 28,060 KRW DOM change. Excludes display paint, typing and browser launch. Encoded GET bodies include HTML, CSS, scripts and Worker dependencies, exclude POST and headers.',
  pages: {},
}
const variants = [
  ['react', 'server'],
  ['vue', 'server'],
  ['react', 'worker'],
  ['vue', 'worker'],
]
async function visit([renderer, engine]) {
  const name = renderer + '-' + engine
  const row = (report.pages[name] ??= { measurements: [] })
  const context = await browser.newContext({
    userAgent: 'Kkwari-' + renderer + '/1',
    locale: 'ko-KR',
    viewport: { width: 1280, height: 800 },
  })
  const page = await context.newPage()
  page.setDefaultTimeout(7500)
  const errors = [],
    get = new Map(),
    actions = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (['warning', 'error'].includes(m.type())) errors.push(m.text())
  })
  context.on('response', (res) => {
    const path = new URL(res.url()).pathname
    if (!res.ok()) errors.push([path, res.status()])
    if (res.request().method() === 'POST') actions.push(path)
    else
      get.set(path, {
        bytes: Number(res.headers()['content-length']),
        encoding: res.headers()['content-encoding'] ?? 'identity',
      })
  })
  try {
    await page.addInitScript(() => {
      const timing = (window.measurements = {})
      const measure = new MutationObserver(() => {
        if (document.documentElement?.dataset.ready !== 'true') return
        const total = document.querySelector('.total')?.textContent
        if (total === '19,060원' && document.querySelector('.primary:enabled'))
          timing.ready ??= performance.now()
        if (total === '28,060원' && timing.submit) timing.changed ??= performance.now()
      })
      measure.observe(document, { childList: true, subtree: true, attributes: true, characterData: true })
      document.addEventListener(
        'submit',
        () => {
          timing.submit = performance.now()
        },
        true,
      )
    })
    const response = await page.goto(server.url + '/studio' + (engine === 'worker' ? '?engine=worker' : ''))
    assert.equal(response.headers()['x-relay-renderer'], renderer)
    await page.waitForFunction(() => window.measurements.ready)
    await page.getByRole('spinbutton').fill('201')
    await page.getByRole('button', { name: '견적 계산' }).click()
    await page.waitForFunction(() => window.measurements.changed)
    const { ready, changed, submit } = await page.evaluate(() => window.measurements)
    assert.deepEqual(errors, [])
    assert.deepEqual(actions, engine === 'worker' ? ['/studio/effect', '/studio/effect'] : ['/studio/send'])
    assert.ok(!get.has('/studio-ui/' + (renderer === 'vue' ? 'react' : 'vue') + '.mjs'))
    assert.ok([...get.values()].every((r) => r.bytes > 0))
    const sum = (re) => [...get].filter(([path]) => re.test(path)).reduce((n, [, r]) => n + r.bytes, 0)
    const bytes = { js: sum(/\.mjs$/), wasm: sum(/\.wasm$/), html: sum(/\/studio$/), total: sum(/./) }
    assert.equal(bytes.wasm > 0, engine === 'worker')
    assert.ok(bytes.js > 0 && bytes.html > 0 && changed > submit && submit > ready)
    row.assets ??= Object.fromEntries(get)
    row.encodedBytes ??= bytes
    assert.deepEqual(bytes, row.encodedBytes)
    row.measurements.push({ ready: round(ready), recalculate: round(changed - submit) })
  } finally {
    await context.close()
  }
}
try {
  for (let i = 0; i < samples; i++)
    for (let j = 0; j < variants.length; j++) await visit(variants[(i + j) % variants.length])
  for (const [name, item] of Object.entries(report.pages)) {
    for (const k of ['ready', 'recalculate']) item[k] = distribution(item.measurements.map((v) => v[k]))
    console.error(
      name,
      'ready',
      item.ready.p50,
      'recalculate',
      item.recalculate.p50,
      'bodies',
      item.encodedBytes.total,
    )
  }
  report.ok = true
  console.log(JSON.stringify(report, null, 2))
} finally {
  await browser.close()
  await server.close()
  await processDB.close()
  rmSync(dir, { recursive: true, force: true })
}
