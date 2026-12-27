import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { launch } from '../scripts/browser.mjs'
import { startCatalogue } from '../server/catalogue.mjs'
import { compilePlan } from '../publication/plan.mjs'
import { servePublic } from '../server/public.mjs'
import { readers } from '../examples/readers/serve.mjs'
import { replaceDocument } from './publication/vendor.mjs'
import expected from './publication/expect.json' with { type: 'json' }
const shots = process.env.KKWARI_SCREENSHOTS
if (shots) mkdirSync(shots, { recursive: true })
const axe = readFileSync('node_modules/axe-core/axe.min.js', 'utf8')
const before = [
  ['101부', '2도', '61장', '122회', '2팩', '15,760원', '3,300원', '19,060원'],
  ['201부', '2도', '111장', '222회', '3팩', '23,760원', '4,300원', '28,060원'],
]
const after = [before[0], [...before[1].slice(0, 6), '4,600원', '28,360원']]
const results = []
for (const name of (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')) {
  const browser = await launch(name)
  const dir = mkdtempSync(join(tmpdir(), 'kkwari-consumer-'))
  const file = join(dir, 'offers.db')
  const b = await startCatalogue({ scope: 'public', file })
  const db = new DatabaseSync(file)
  const app = await servePublic(compilePlan(), {
    mode: 'request',
    port: 0,
    endpoint: b.connection.url,
    key: b.connection.key,
  })
  const client = await readers(app.url + '/print/')
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    page.setDefaultTimeout(5000)
    const failures = [],
      reads = [],
      warnings = [],
      accessibility = []
    const checkShot = async (key) => {
      if (shots && name === 'chromium')
        await page.screenshot({ path: join(shots, key + '.png'), fullPage: true })
    }
    page.on('pageerror', (e) => failures.push(e.message))
    page.on('console', (m) => {
      if (['error', 'warning'].includes(m.type())) warnings.push(m.text())
    })
    page.on('request', (r) => {
      if (r.method() !== 'GET' || ![app.url, client.url].includes(new URL(r.url()).origin))
        failures.push(r.url())
      if (r.url().endsWith('document.json')) reads.push(r)
    })
    page.on('response', (r) => {
      if (r.status() >= 400) failures.push(r.status())
    })
    const seen = page.waitForResponse((r) => r.url().endsWith('document.json'))
    const response = await page.goto(client.url)
    assert.equal(response.headers()['x-robots-tag'], 'noindex')
    const first = await (await seen).json()
    assert.deepEqual(first.rows, expected.print)
    assert.equal(first.url, app.url + '/print/')
    const choose = async (name) => page.getByRole('button', { name, exact: true }).click()
    const audit = async (view) => {
      const report = await page.evaluate(async () => {
        const { violations, incomplete, passes } = await window.axe.run(document)
        return {
          violations: violations.map((v) => [v.id, v.nodes[0].failureSummary]),
          incomplete: incomplete.map((v) => v.id),
          passes: passes.length,
        }
      })
      assert.deepEqual(report.violations, [])
      accessibility.push({ view, ...report })
    }
    const check = async (view, values, doc) => {
      const react = view === 'React'
      const target = page.locator('#' + view.toLowerCase())
      await target.locator('[data-revision="' + doc.revision + '"]').waitFor()
      assert.equal(await page.locator('h1').textContent(), expected.titles['/print/'])
      assert.equal(await page.locator('.lead').textContent(), doc.summary)
      assert.deepEqual(await page.locator('.copy').allTextContents(), doc.paragraphs)
      assert.equal(
        await page.getByRole('button', { name: view, exact: true }).getAttribute('aria-pressed'),
        'true',
      )
      assert.equal(
        await page.locator('#json').getAttribute('href'),
        doc.url + 'document.json?v=' + doc.revision,
      )
      const actual = await target.locator(react ? 'dd' : 'td').allTextContents()
      assert.deepEqual(
        actual,
        react ? values.flat() : values[0].flatMap((_, i) => values.map((row) => row[i])),
      )
      const sizes = [320, 390, 768, 1280]
      await page.locator('img.print').evaluate((img) => img.decode())
      for (const width of sizes) {
        await page.setViewportSize({ width, height: 900 })
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
        assert.equal(await page.locator('img.print').evaluate((img) => img.naturalWidth), 1280)
        assert.ok(
          await target
            .locator(react ? 'dd' : 'td')
            .evaluateAll((nodes) => nodes.every((n) => n.scrollWidth <= n.clientWidth + 1)),
        )
        if (values === before && (width === 390 || width === 1280))
          await checkShot(view.toLowerCase() + '-' + width)
      }
    }
    await page.evaluate(axe)
    await check('React', before, first)
    await audit('React')
    assert.equal((await reads[0].allHeaders()).cookie, undefined)
    assert.equal((await reads[0].allHeaders()).authorization, undefined)
    assert.equal(reads.length, 1)
    await choose('Vue')
    await check('Vue', before, first)
    await audit('Vue')
    await choose('React')
    await check('React', before, first)
    assert.equal(reads.length, 1)
    assert.equal(b.calls.length, 2)
    db.prepare('update offers set unitKrw=? where vendorId=?').run(
      expected.changed.unitKrw,
      expected.changed.vendor,
    )
    const update = page.waitForResponse((r) => r.url().endsWith('document.json'))
    await choose('다시 읽기')
    const next = await (await update).json()
    assert.notEqual(next.revision, first.revision)
    assert.deepEqual(
      next.rows.map((r) => r.totalKrw),
      expected.changed.totals,
    )
    await check('React', after, next)
    await choose('Vue')
    await check('Vue', after, next)
    assert.equal(reads.length, 2)
    assert.equal(b.calls.length, 4)
    await page.getByText('새 버전으로 바뀌었습니다.').waitFor()
    await choose('다시 읽기')
    await page.getByText('같은 버전입니다.').waitFor()
    await check('Vue', after, next)
    assert.equal(reads.length, 3)
    await page.route(
      app.url + '/print/document.json',
      (route) =>
        replaceDocument(route, (doc) => {
          doc.rows[1].totalKrw = '28360'
        }),
      { times: 1 },
    )
    await choose('다시 읽기')
    await page.getByText('새 문서를 받을 수 없어 이전 버전을 표시합니다.').waitFor()
    await check('Vue', after, next)
    await choose('React')
    await check('React', after, next)
    assert.equal(reads.length, 4)
    assert.equal(b.drafts(), 0)
    assert.deepEqual(failures, [])
    assert.deepEqual(warnings, [])
    results.push({
      name,
      version: browser.version(),
      accessibility,
      malformedRefreshPreserved: true,
      firstReads: 1,
      extraReadsForSwitches: 0,
      views: ['React', 'Vue', 'React', 'Vue'],
      checkedValuesPerView: 16,
      initial: before[1][7],
      updated: after[1][7],
      widths: [320, 390, 768, 1280],
      failures,
      warnings,
    })
  } finally {
    await browser.close()
    await client.close()
    await app.close()
    db.close()
    await b.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
console.log(JSON.stringify({ ok: true, results }))
