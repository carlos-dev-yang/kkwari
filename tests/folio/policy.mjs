// One immutable browser build and one Rust build per target, real Go
// processes re-opening the same orders with different delivery parameters.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildGo } from '../../server/folio/go.mjs'
import { startFolio } from '../../server/folio/site.mjs'
import { launch } from '../../scripts/browser.mjs'
const bin = buildGo()
const results = []
for (const name of (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')) {
  const target = name === 'webkit' ? 'wasm' : 'native'
  const dir = mkdtempSync(join(tmpdir(), 'folio-policy-')),
    file = join(dir, 'orders.json')
  const browser = await launch(name)
  let bundle
  const sent = [],
    problems = [],
    history = []
  async function test(delivery, title, first, expected, stage, order = true) {
    const app = await startFolio({
      target,
      bin,
      file,
      delivery,
      trace: (e) => {
        if (e.type === 'http' && e.action === 'market.order') sent.push(e.status)
      },
    })
    const p = await browser.newPage({ viewport: { width: 1360, height: 900 } })
    p.setDefaultTimeout(6500)
    const button = (name) => p.getByRole('button', { name, exact: true })
    const amount = (value) => p.locator('aside dd[data-total="' + value + '"]').waitFor()
    const dialog = (name) => p.getByRole('dialog', { name, exact: true })
    const money = (value) => value.toLocaleString('ko-KR') + '원'
    const commands = []
    p.on('pageerror', (e) => problems.push(e.message))
    p.on('console', (m) => {
      if (['error', 'warning'].includes(m.type())) problems.push(m.text())
    })
    p.on('request', (r) => {
      if (r.url().endsWith('/view/send')) commands.push(r.postDataJSON())
    })
    try {
      const js = Buffer.from(await (await fetch(app.urls.seoyun + '/assets/shop.js')).arrayBuffer())
      assert.ok(js.byteLength > 200)
      if (bundle) assert.deepEqual(js, bundle)
      else bundle = js
      await p.goto(app.urls.seoyun + '/shop')
      await amount(0)
      if (history.length) {
        await button('내 주문').click()
        const archive = dialog('내 주문')
        for (const due of history) await archive.getByText(money(due), { exact: true }).waitFor()
        await archive.getByRole('button', { name: '닫기' }).click()
      }
      await button('블루 가든 담기').click()
      await amount(first)
      if (title) {
        await button(title + ' 담기').click()
        await amount(expected)
      }
      await button('주문하기').click()
      await dialog('주문 확인')
        .locator('dd[data-total="' + expected + '"]')
        .waitFor()
      if (order) {
        await button('주문 확정').click()
        await dialog('내 주문').getByText(money(expected), { exact: true }).waitFor()
        history.push(expected)
        assert.deepEqual(
          commands.filter((c) => c.action === 'market.order').map((c) => c.input),
          [{}],
        )
      }
      assert.doesNotMatch(JSON.stringify(commands), /freeFromKrw|feeKrw|dueKrw|policy/)
      const db = JSON.parse(readFileSync(file))
      assert.deepEqual(
        db.Orders.map((o) => o.Amount),
        history,
      )
      assert.equal(db.Available.blue, 84 - history.length)
      stage.push({ first, review: expected, order, visibleHistory: history.slice() })
    } finally {
      await p.close()
      await app.close()
    }
  }
  const stages = []
  try {
    await test(undefined, '오후의 온도', 31000, 52000, stages)
    const updated = { freeFromKrw: '60000', feeKrw: '3000' }
    await test(updated, '오후의 온도', 31000, 55000, stages)
    await test(updated, '여름의 해안', 31000, 60000, stages)
    await test({ ...updated, feeKrw: '4500' }, null, 32500, 32500, stages, false)
    assert.deepEqual(sent, [200, 200, 200])
    assert.deepEqual(problems, [])
    results.push({ name, target, stages, sameEntry: true, posts: sent.length, problems })
  } finally {
    await browser.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
console.log(JSON.stringify({ ok: true, results }))
