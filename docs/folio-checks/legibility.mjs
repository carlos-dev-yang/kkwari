// Resolve the chart axis and sales labels that axe flags for review. Check
// computed foregrounds, opaque backgrounds and text bounds at two sizes.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { launch } from '../../scripts/browser.mjs'
import { startFolio } from '../../server/folio/site.mjs'

const dir = mkdtempSync(join(tmpdir(), 'folio-labels-'))
const app = await startFolio({ file: join(dir, 'example.json') })
const axe = readFileSync('node_modules/axe-core/axe.min.js', 'utf8')
const results = []
async function examine() {
  const issues = []
  const result = await window.axe.run({ runOnly: ['color-contrast'] })
  const review = result.incomplete.flatMap((r) => r.nodes.map((v) => v.target[0]))
  const unknown = review.filter(
    (selector) =>
      !document
        .querySelector(selector)
        ?.matches('.graph text, .sales .chart-head h2, .sales thead th, .sales th a, .method'),
  )
  const lum = (rgb) => {
    if (!/^rgb\(/.test(rgb)) throw Error('non-opaque colour ' + rgb)
    const [r, g, b] = rgb.match(/\d+/g).map((n) => {
      const x = Number(n) / 255
      return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const labels = [
    ...document.querySelectorAll('.graph text, .sales .chart-head h2, .sales thead th, .sales th a, .method'),
  ]
  const ratios = new Set(),
    axis = []
  for (const el of labels) {
    const svg = el.matches('.graph text')
    const fg = getComputedStyle(el)[svg ? 'fill' : 'color']
    let node = el
    while (node.parentElement && getComputedStyle(node).backgroundColor === 'rgba(0, 0, 0, 0)')
      node = node.parentElement
    const bg = getComputedStyle(node).backgroundColor
    const [lower, higher] = [lum(fg), lum(bg)].sort((a, b) => a - b)
    ratios.add(Math.round((100 * (higher + 0.05)) / (lower + 0.05)) / 100)
    el.scrollIntoView({ block: 'center' })
    if (svg) {
      const box = el.getBoundingClientRect()
      const chart = el.closest('.panel').getBoundingClientRect()
      if (box.left < chart.left || box.right > chart.right || box.height <= 0 || box.width <= 0)
        issues.push(el.outerHTML)
      axis.push(el)
    } else {
      const range = document.createRange()
      range.selectNodeContents(el.lastChild)
      const visible = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0)
      if (
        !visible.length ||
        visible.some((r) => !el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)))
      )
        issues.push(el.textContent.slice(0, 26))
    }
  }
  const rects = axis.map((el) => el.getBoundingClientRect())
  for (const [i, a] of rects.entries())
    for (const b of rects.slice(0, i))
      if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)
        issues.push('axis overlap ' + i)
  window.scrollTo(0, 0)
  return {
    reviewed: review.length,
    labels: labels.length,
    axis: axis.length,
    ratios: [...ratios],
    unresolved: unknown,
    geometry: issues,
    violations: result.violations.map((r) => r.id),
  }
}
try {
  for (const name of (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')) {
    const browser = await launch(name)
    try {
      const page = await browser.newPage({ viewport: { width: 1536, height: 1024 } })
      page.setDefaultTimeout(7500)
      await page.goto(app.urls.daon + '/live')
      await page.locator('main[data-sequence] .graph text').first().waitFor()
      await page.evaluate(axe)
      for (const [width, height] of [
        [1536, 1024],
        [390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await page.evaluate(() => document.fonts.ready)
        for (const paused of [false, true]) {
          if (paused) await page.getByRole('button', { name: '일시정지' }).click()
          await page.getByRole('button', { name: paused ? '실시간 재개' : '일시정지' }).waitFor()
          const item = await page.evaluate(examine)
          assert.deepEqual(
            [item.unresolved, item.geometry, item.violations],
            [[], [], []],
            name + '/' + width + ' ' + JSON.stringify(item),
          )
          assert.ok(item.axis >= 8 && item.labels > item.axis && Math.min(...item.ratios) >= 4.5)
          results.push({ name, width, paused, ...item })
          if (paused) await page.getByRole('button', { name: '실시간 재개' }).click()
        }
      }
    } finally {
      await browser.close()
    }
  }
  console.log(JSON.stringify({ ok: true, results }))
} finally {
  await app.close()
  rmSync(dir, { recursive: true, force: true })
}
