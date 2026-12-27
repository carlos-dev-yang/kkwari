// Real elapsed time. Kept separate so the normal change loop stays short.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startFolio } from '../../server/folio/site.mjs'
import { launch } from '../../scripts/browser.mjs'
const directory = mkdtempSync(join(tmpdir(), 'folio-clock-'))
const file = join(directory, 'orders.json')
const stages = []
const trace = []
const app = await startFolio({ file, trace: (e) => trace.push(e) })
let browser
try {
  browser = await launch('chromium')
  const [shop, report] = await Promise.all([browser.newPage(), browser.newPage()])
  const button = (p, name) => p.getByRole('button', { name, exact: true })
  await Promise.all([shop.goto(app.urls.seoyun + '/shop'), report.goto(app.urls.daon + '/live')])
  await button(report, '5분').click()
  await report.locator('.range button[aria-pressed=true]').filter({ hasText: /^5분$/ }).waitFor()
  await button(shop, '블루 가든 담기').click()
  await button(shop, '주문하기').click()
  const start = performance.now()
  await button(shop, '주문 확정').click()
  for (const [stage, title, label] of [
    ['ordered', '주문 접수', '주문 접수'],
    ['printing', '제작 중', '제작 시작'],
    ['shipped', '발송 완료', '발송 완료'],
  ]) {
    await shop.locator('dialog [data-order]').getByText(title, { exact: true }).waitFor({ timeout: 68000 })
    await report.locator('.recent').getByText(label, { exact: true }).waitFor({ timeout: 4000 })
    const state = JSON.parse(readFileSync(file))
    assert.equal(state.Orders.length, 1)
    assert.equal(state.Orders[0].Stage, stage)
    assert.equal(state.Available.blue, 83)
    assert.equal(await button(shop, '주문 취소').count(), stage === 'ordered' ? 1 : 0)
    await report.locator('[data-metric="revenueKrw"][data-value="31000"]').waitFor({ timeout: 5000 })
    const elapsed = Number(((performance.now() - start) / 1000).toFixed(1))
    stages.push({ stage, elapsed, version: state.Version })
    console.error('Go / shop / live', stage, elapsed, 's')
  }
  assert.ok(stages[1].elapsed >= 58 && stages[2].elapsed >= 118)
  assert.equal(
    trace.filter((e) => e.type === 'http' && e.method === 'POST' && e.action === 'market.order').length,
    1,
  )
  console.log(
    JSON.stringify({ test: 'Go wall clock → separate React observers', stages, posts: 1, amountKrw: 31000 }),
  )
} finally {
  await browser?.close()
  await app.close()
  rmSync(directory, { recursive: true, force: true })
}
