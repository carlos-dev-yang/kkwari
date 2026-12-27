// Positive control followed by three isolated display faults. All four end
// with identical text, version and ledger. The ordinary audit must distinguish them.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from '../../scripts/browser.mjs'
import { startFolio } from '../../server/folio/site.mjs'
import { frameAudit } from '../../tests/folio/frame-audit.mjs'

async function run(name) {
  const dir = mkdtempSync(join(tmpdir(), 'folio-faults-')),
    file = join(dir, 'demo.json')
  const audit = frameAudit()
  const writes = [],
    errors = [],
    trials = []
  let browser, app
  try {
    app = await startFolio({
      file,
      target: name === 'webkit' ? 'wasm' : 'native',
      intercept: (r) => {
        audit.response(r)
        if (r.method !== 'GET') writes.push([r.action, r.status])
      },
    })
    browser = await launch(name)
    const page = await browser.newPage({ viewport: { width: 1360, height: 900 } })
    page.setDefaultTimeout(6500)
    page.on('pageerror', (err) => errors.push(err.message))
    page.on('console', (msg) => {
      if (['warning', 'error'].includes(msg.type())) errors.push(msg.text())
    })
    await page.goto(app.urls.seoyun + '/shop')
    await page.getByRole('button', { name: '블루 가든 담기', exact: true }).click()
    await page.locator('main[data-sequence="2"][aria-busy=false] aside dd[data-total="31000"]').waitFor()
    const total = page.locator('aside dd[data-total]')
    assert.equal(await total.innerText(), '31,000원')
    for (const fault of ['none', 'blank', 'wrong', 'regress']) {
      await audit.attach(page, 'shop')
      const injected = await total.evaluate(async (node, kind) => {
        const next = () => new Promise(requestAnimationFrame)
        const main = document.querySelector('main')
        const snapshot = () => [Number(main.dataset.sequence), node.textContent]
        const [sequence, body] = snapshot()
        const text = node.firstChild
        await next()
        if (kind === 'blank') text.data = ''
        if (kind === 'wrong') text.data = '28,000원'
        if (kind === 'regress') main.dataset.sequence = '1'
        const changed = snapshot()
        await next()
        if (kind === 'regress') main.dataset.sequence = String(sequence)
        if (kind === 'blank' || kind === 'wrong') text.data = body
        await next()
        return { before: [sequence, body], changed, final: snapshot() }
      }, fault)
      assert.deepEqual(injected.before, [2, '31,000원'])
      assert.deepEqual(injected.final, injected.before)
      let finding
      try {
        await audit.detach(page)
      } catch (e) {
        assert.equal(e.code, 'ERR_ASSERTION')
        finding = e.message.split('\n')[0]
        if (fault === 'regress') assert.match(finding, /rolled back from 2 to 1/)
        else {
          assert.equal(finding, 'seoyun/shop/2 torn DOM')
          assert.deepEqual(e.expected, { units: 1, totals: [31000] })
          assert.deepEqual(e.actual, { units: 1, totals: [fault === 'blank' ? null : 28000] })
        }
      }
      assert.equal(Boolean(finding), fault !== 'none')
      trials.push({ fault, ...injected, finding: finding ?? null })
    }
    await page.getByRole('button', { name: '컨트롤러 기록', exact: true }).click()
    const projection = JSON.parse(await page.locator('.inspect pre').textContent())
    assert.deepEqual([projection.sequence, projection.totalKrw], [2, 31000])
    const data = JSON.parse(readFileSync(file, 'utf8'))
    assert.deepEqual(data.Carts.seoyun.Items, { blue: 1 })
    assert.deepEqual(writes, [['market.adjust', 200]])
    assert.deepEqual(errors, [])
    return { name, trials, writes, sequence: projection.sequence, totalKrw: projection.totalKrw }
  } finally {
    await browser?.close()
    await app?.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
const results = []
for (const name of (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')) results.push(await run(name))
console.log(JSON.stringify({ ok: true, results }, null, 2))
