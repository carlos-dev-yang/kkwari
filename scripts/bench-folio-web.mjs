// Measure the browser-side interval separately from the isolated HTTP cost.
// This is a double-RAF approximation of rendering, not a display timestamp.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { compile } from './compile.mjs'
import { launch } from './browser.mjs'
import { distribution, machine } from './stats.mjs'
const samples = Number(process.env.FOLIO_SAMPLES ?? 20)
assert.ok(Number.isInteger(samples) && samples >= 10 && samples <= 250)
compile()
const { startFolio } = await import('../server/folio/site.mjs')
const dir = mkdtempSync(join(tmpdir(), 'folio-renders-'))
const app = await startFolio({ file: join(dir, 'bench.json') })
const results = []
try {
  for (const name of (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')) {
    const browser = await launch(name)
    try {
      const timings = [],
        load = []
      const pages = await Promise.all(
        ['shop', 'shop', 'live', 'feed'].map(async (screen) => {
          const p = await browser.newPage({ viewport: { width: 1360, height: 900 } })
          await p.addInitScript(() => {
            new MutationObserver((_, observer) => {
              if (!document.querySelector('main[data-sequence]')) return
              window.firstFrame = performance.now()
              observer.disconnect()
            }).observe(document, { childList: true, subtree: true, attributes: true })
            document.addEventListener(
              'click',
              () => {
                const start = performance.now()
                let resolve
                window.result = new Promise((r) => (resolve = r))
                const before = document.querySelector('main').dataset.sequence
                const probe = new MutationObserver(() => {
                  const main = document.querySelector('main')
                  if (!main || main.ariaBusy === 'true' || main.dataset.sequence === before) return
                  const dom = performance.now() - start
                  const total = Number(document.querySelector('aside [data-total]').dataset.total)
                  probe.disconnect()
                  requestAnimationFrame(() =>
                    requestAnimationFrame(() => resolve({ dom, render: performance.now() - start, total })),
                  )
                })
                probe.observe(document.querySelector('main'), { attributes: true })
              },
              true,
            )
          })
          await p.goto(app.urls.seoyun + '/' + screen)
          await p.locator('main[data-sequence]').waitFor()
          await p.waitForFunction(() => window.firstFrame > 0)
          load.push({
            screen,
            ...(await p.evaluate(() => ({
              firstViewMs: Math.round(window.firstFrame),
              initialJS: performance
                .getEntriesByType('resource')
                .filter((e) => e.name.endsWith('.js'))
                .reduce((sum, e) => sum + e.encodedBodySize, 0),
            }))),
          })
          return p
        }),
      )
      const [shop, other] = pages
      for (let i = 0; i < samples * 2 + 4; i++) {
        const add = i % 2 === 0
        const total = add ? 31000 : 0
        await shop
          .getByRole('button', { name: add ? '블루 가든 담기' : '블루 가든 삭제', exact: true })
          .click({ timeout: 5000 })
        await Promise.all(
          [other, shop].map((p) =>
            p.locator('aside [data-total="' + total + '"]').waitFor({ timeout: 5000 }),
          ),
        )
        const value = await shop.evaluate(() => window.result)
        assert.equal(value.total, total)
        if (i >= 4) timings.push(value)
      }
      results.push({
        name,
        version: browser.version(),
        load,
        dom: distribution(timings.map((d) => d.dom)),
        twoRAF: distribution(timings.map((d) => d.render)),
      })
    } finally {
      await browser.close()
    }
  }
  console.log(JSON.stringify({ ok: true, machine: machine(), units: 'ms, script transfer bytes', results }))
} finally {
  await app.close()
  rmSync(dir, { recursive: true, force: true })
}
