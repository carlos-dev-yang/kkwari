// A separate temporary Go database for each placement. The same tab and
// controller stay alive across renderer swaps. Measure in the page's clock.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { root } from '../node/paths.mjs'
import { demo } from '../tests/realtime/helper.mjs'
import { distribution, machine, round } from './stats.mjs'
import { launch } from './browser.mjs'

const pack = JSON.parse(execFileSync(root + 'kkwari', ['pack', 'gallery'], { encoding: 'utf8' }))
const samples = 20,
  warmup = 3
const results = []
function instrument() {
  const mark = () => {
    if (window.firstChoice !== undefined || !document.querySelector('main article[data-sku] button:enabled'))
      return
    window.firstChoice = performance.now()
    first.disconnect()
  }
  const first = new MutationObserver(mark)
  first.observe(document, { childList: true, subtree: true, attributes: true })
  document.addEventListener(
    'click',
    (event) => {
      const work = event.target.closest('article[data-sku]')
      if (!work || !event.target.closest('button')) return
      const main = document.querySelector('main')
      const seen = Number(main.dataset.sequence)
      const start = performance.now()
      window.sample = new Promise((resolve, reject) => {
        const observer = new MutationObserver(() => {
          if (
            !document.querySelector(
              'article[data-sku="' + work.dataset.sku + '"] button[aria-pressed=true]',
            ) ||
            main.getAttribute('aria-busy') !== 'false' ||
            Number(main.dataset.sequence) === seen
          )
            return
          const dom = performance.now() - start
          const sequence = Number(main.dataset.sequence)
          observer.disconnect()
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              clearTimeout(timer)
              resolve({ dom, sequence, render: performance.now() - start })
            }),
          )
        })
        const timer = setTimeout(() => {
          observer.disconnect()
          reject(Error('Expected a settled choice'))
        }, 5000)
        observer.observe(main, { subtree: true, childList: true, attributes: true })
      })
    },
    true,
  )
}
for (const name of (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')) {
  const browser = await launch(name)
  try {
    for (const engine of ['native', 'worker']) {
      let cleanup,
        number = 0
      const app = await demo({ after: (fn) => (cleanup = fn) }, { pkg: pack, headless: false })
      try {
        for (const transport of ['ws', 'sse']) {
          const p = await browser.newPage({ viewport: { width: 1360, height: 900 }, locale: 'ko-KR' })
          p.setDefaultTimeout(9000)
          const issues = []
          p.on('console', (m) => {
            if (['error', 'warning'].includes(m.type())) issues.push(m.text().slice(0, 180))
          })
          p.on('pageerror', (e) => issues.push(e.message))
          await p.addInitScript(instrument)
          await p.goto(
            app.urls.seoyun + '/vote?transport=' + transport + (engine === 'worker' ? '&engine=worker' : ''),
          )
          await p.locator('main[aria-busy=false] article button:enabled').first().waitFor()
          const firstChoiceMs = round(await p.evaluate(() => window.firstChoice))
          const activity = () => app.events.filter((e) => e.type === 'source' && e.opened).length
          const before = activity()
          const renderers = []
          for (const ui of ['react', 'vue', 'dom']) {
            if (ui !== 'react') {
              await p.getByLabel('화면 방식').selectOption(ui)
              await p
                .locator('main[data-renderer=' + ui + '] article button:enabled')
                .first()
                .waitFor()
            }
            const dom = [],
              render = []
            for (let i = 0; i < samples + warmup; i++) {
              const sku = ['blue', 'coast', 'sun'][number % 3]
              await p.locator('article[data-sku=' + sku + '] button').click()
              const step = await p.evaluate(() => window.sample)
              number++
              assert.equal(step.sequence, number + 1)
              assert.equal(app.db().Votes.seoyun, sku)
              if (i >= warmup) {
                dom.push(step.dom)
                render.push(step.render)
              }
            }
            renderers.push({ ui, domMs: distribution(dom), twoAnimationFramesMs: distribution(render) })
          }
          assert.equal(app.db().Receipts.length, number)
          assert.equal(activity(), before)
          assert.deepEqual(issues, [])
          results.push({
            name,
            version: browser.version(),
            engine,
            transport,
            firstChoiceMs,
            renderers,
            issues,
            committed: (samples + warmup) * renderers.length,
            additionalSources: activity() - before,
          })
          await p.close()
        }
      } finally {
        await cleanup()
      }
    }
  } finally {
    await browser.close()
  }
}
console.log(
  JSON.stringify({
    ok: true,
    samples,
    warmup,
    machine: machine(),
    worker: { cases: pack.cases, runs: pack.runs, wasm: pack.sizes['engine.wasm'] },
    results,
  }),
)
