// The same deployed renderer must show only the current host binding. No DOM
// harness selects permissions, reads engine internals or constructs a state.
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { launch } from '../scripts/browser.mjs'
import { demo } from '../examples/readers/demo.mjs'
const axe = readFileSync('node_modules/axe-core/axe.min.js', 'utf8')
const shots = process.env.KKWARI_SCREENSHOTS
if (shots) mkdirSync(shots, { recursive: true })
const results = []
const button = (page, name) => page.getByRole('button', { name, exact: true })
const click = (page, name) => button(page, name).click()
const text = (page, value) =>
  page.getByText(value, { exact: true }).filter({ visible: true }).first().waitFor()
const price = (page, amount) => text(page, amount + '원')
const counts = (app) => Object.values(app.calls).map((list) => list.length)

for (const name of (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')) {
  const browser = await launch(name)
  const failures = [],
    warnings = [],
    audits = [],
    opened = [],
    denials = []
  const target = name === 'webkit' ? 'wasm' : 'native'
  let block = false
  const release = Promise.withResolvers(),
    started = Promise.withResolvers()
  const app = await demo({
    target,
    beforeRequest: async () => {
      if (!block) return
      started.resolve()
      await release.promise
    },
  })
  const viewport = { width: 1360, height: 940 }
  const shot = async (page, key, width = 1360) => {
    await page.setViewportSize(width === 1360 ? viewport : { width, height: 844 })
    await page.locator('img.print').evaluate((img) => img.decode())
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      key + ' page overflow at ' + width,
    )
    const overflow = await page
      .locator('dd:visible,td:visible,button:visible')
      .evaluateAll((list) =>
        list.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent),
      )
    assert.deepEqual(overflow, [], key + ' text overflow at ' + width)
    if (shots && name === 'chromium')
      await page.screenshot({ path: join(shots, key + '-' + width + '.png'), fullPage: true })
  }
  const audit = async (page, label) => {
    const result = await page.evaluate(async () => {
      const report = await window.axe.run(document)
      return {
        violations: report.violations.map((v) => [v.id, v.nodes[0].failureSummary]),
        incomplete: report.incomplete.map((v) => v.id),
        passes: report.passes.length,
      }
    })
    assert.deepEqual(result.violations, [], label)
    audits.push({ label, ...result })
  }
  async function open(key) {
    const page = await browser.newPage({ viewport })
    page.setDefaultTimeout(7500)
    page.on('pageerror', (e) => failures.push([key, e.message]))
    page.on('console', (m) => {
      if (!['error', 'warning'].includes(m.type())) return
      if (block && key === 'personal' && m.text().includes('403')) denials.push('console')
      else warnings.push([key, m.text()])
    })
    page.on('response', (r) => {
      if (block && key === 'personal' && r.url() === app.urls.personal + 'view/send' && r.status() === 403)
        denials.push('403')
      else if (r.status() >= 400) failures.push([key, r.url(), r.status()])
    })
    page.on('websocket', (socket) => {
      if (socket.url() !== app.urls[key].replace('http:', 'ws:') + 'view/events')
        failures.push([key, 'unexpected subscription', socket.url()])
      socket.on('framesent', () => failures.push([key, 'sent data on a read-only subscription']))
      opened.push(key)
    })
    page.on('request', (req) => {
      if (req.url().endsWith('/view/open')) failures.push([key, 'second or buffered subscription'])
      if (
        ![app.urls[key], app.urls.original].some((url) => new URL(req.url()).origin === new URL(url).origin)
      )
        failures.push([key, req.url()])
    })
    await page.goto(app.urls[key])
    await page.locator('#react [data-revision]').waitFor()
    await page.evaluate(axe)
    return page
  }
  try {
    const names = ['published', 'visitor', 'personal', 'purchasing', 'pricing']
    const bundles = await Promise.all(
      names.map(async (key) => Buffer.from(await (await fetch(app.urls[key] + 'reader.js')).arrayBuffer())),
    )
    for (const data of bundles) assert.deepEqual(data, bundles[0])
    assert.doesNotMatch(
      bundles[0].toString(),
      /\b(sourcing|owner|grants|review|propose)\b|Bearer |pricebook|rates\.|press\.|vendorId|unitKrw|receiptId|현재 견적 보관|단가 변경/,
    )
    const [pub, visitor, me, buyer, editor] = await Promise.all(names.map(open))
    assert.deepEqual([...opened].sort(), [...names].sort())
    await price(pub, '28,060')
    await price(me, '19,060')
    await price(visitor, '19,060')
    await text(buyer, '공급사')
    await price(editor, '1,000')
    const save = '현재 견적 보관'
    assert.equal(await pub.locator('#actions form').count(), 0)
    assert.equal(await visitor.locator('#actions form').count(), 1)
    assert.equal(await button(me, save).count(), 1)
    assert.equal(await button(buyer, save).count(), 0)
    for (const page of [pub, visitor, me])
      assert.equal(await page.locator('[data-field=vendorId]').count(), 0)
    for (const width of [1360, 390, 320]) await shot(pub, 'published', width)
    await audit(pub, 'published')
    const reads = counts(app)
    for (const page of [pub, visitor, me, buyer, editor]) {
      const rev = await page.locator('#react [data-revision]').getAttribute('data-revision')
      const values = await page.locator('#react dd').allTextContents()
      await click(page, 'Vue')
      assert.equal(await page.locator('#vue [data-revision]').getAttribute('data-revision'), rev)
      const cells = await page.locator('#vue td').allTextContents()
      assert.deepEqual(
        cells,
        page === pub ? values.slice(0, 8).flatMap((v, i) => [v, values[i + 8]]) : values,
      )
      await click(page, 'React')
    }
    assert.deepEqual(counts(app), reads)
    const copies = me.getByLabel('인쇄 부수', { exact: true })
    await copies.fill('201')
    assert.equal(await button(me, save).isDisabled(), true)
    await click(me, '입력 취소')
    assert.equal(await copies.inputValue(), '101')
    assert.equal(await button(me, save).isDisabled(), false)
    const priorReads = app.calls.account.length
    await copies.fill('201')
    await click(me, '견적 계산')
    // No second action or forced close may be needed to deliver the final
    // update. An HTTP ACK alone cannot complete a render.
    await price(me, '28,060')
    assert.equal(await button(me, save).isEnabled(), true)
    assert.equal(await copies.inputValue(), '201')
    assert.equal(app.calls.account.length, priorReads + 1)
    await audit(me, 'personal')
    for (const width of [1360, 390, 320]) await shot(me, 'personal', width)
    await click(me, 'Vue')
    await click(pub, 'Vue')
    await click(buyer, 'Vue')
    await shot(buyer, 'purchasing', 390)
    await audit(buyer, 'purchasing')
    await audit(editor, 'pricing')
    await shot(editor, 'pricing', 1360)
    await editor.getByLabel('새 단가 (원)').fill('1100')
    const changedField = await editor.getByLabel('새 단가 (원)').elementHandle()
    const pricing = []
    async function checkPrice(renderer, label, before, after) {
      const revision = await editor.locator('#react [data-revision]').getAttribute('data-revision')
      await editor.evaluate(() => {
        // Observe both mounted readers even when only one is visible.
        // The input itself must remain the original DOM node.
        const changes = []
        const sample = () =>
          changes.push({
            inputs: [...document.querySelectorAll('#actions input')].map((el) => el.value),
            react: document.querySelector('#react [data-field=unitKrw] dd')?.textContent,
            vue: document.querySelector('#vue [data-field=unitKrw] td')?.textContent,
            busy: document.querySelector('#actions').ariaBusy,
            enabled: !!document.querySelector('#actions button:enabled:not([hidden])'),
          })
        const watch = new MutationObserver(sample)
        watch.observe(document.querySelector('.facts'), {
          childList: true,
          attributes: true,
          characterData: true,
          subtree: true,
        })
        sample()
        window.priceTrace = () => {
          watch.disconnect()
          sample()
          return changes
        }
      })
      await click(editor, label)
      await editor.waitForFunction((old) => {
        const revision = document.querySelector('#react [data-revision]')?.dataset.revision
        return (
          revision &&
          revision !== old &&
          revision === document.querySelector('#vue [data-revision]')?.dataset.revision &&
          document.querySelector('#actions').ariaBusy === 'false'
        )
      }, revision)
      const frames = await editor.evaluate(() => window.priceTrace())
      assert.ok(frames.some((step) => step.busy === 'true'))
      for (const step of frames) {
        assert.deepEqual(step.inputs, ['b', after])
        if (step.busy === 'true') assert.equal(step.enabled, false)
      }
      const expected = [...new Set([before, after])].map((n) => Number(n).toLocaleString('ko-KR') + '원')
      for (const field of ['react', 'vue']) {
        const values = frames.map((step) => step[field]).filter((v, i, a) => !i || v !== a[i - 1])
        assert.deepEqual(values, expected, field + ' pricing order changed')
      }
      assert.equal(
        await changedField.evaluate((el) => el === document.querySelector('#actions input[name=unitKrw]')),
        true,
      )
      assert.ok(await button(editor, '단가 변경').isEnabled())
      pricing.push({ renderer, label, frames: frames.length, input: after, observed: expected })
    }
    await checkPrice('React', '단가 변경', '1000', '1100')
    await text(editor, '변경을 저장했습니다.')
    await shot(editor, 'pricing-saved', 1360)
    await price(pub, '28,360')
    for (const page of [me, buyer, visitor]) {
      await text(page, '가격표가 바뀌었습니다. 다시 조회해 주세요.')
      assert.equal(await page.locator('dd,td').count(), 0)
      assert.equal(await button(page, save).count(), 0)
    }
    assert.equal(await copies.inputValue(), '201')
    assert.equal(
      app.calls.account.some((e) => e.action === 'press.save'),
      false,
    )
    await shot(me, 'outdated', 390)
    await click(me, '견적 계산')
    await price(me, '28,360')
    await shot(me, 'refreshed', 1360)
    await click(me, save)
    const receipt = me.locator('#vue [data-field=receiptId] td')
    await receipt.waitFor()
    const id = await receipt.textContent()
    assert.match(id, /^[a-f0-9-]{36}$/)
    assert.equal(app.calls.account.filter((e) => e.action === 'press.save').length, 1)
    for (const page of [pub, visitor, buyer, editor])
      assert.doesNotMatch(await page.locator('body').innerText(), new RegExp(id))
    await shot(me, 'receipt', 390)
    await click(me, 'React')
    await text(me, id)
    await audit(me, 'receipt')
    await shot(me, 'receipt', 320)
    assert.equal(await button(editor, '단가 변경').count(), 1)
    assert.equal(await editor.getByLabel('새 단가 (원)').inputValue(), '1100')
    await click(editor, 'Vue')
    await price(editor, '1,100')
    await editor.getByLabel('새 단가 (원)').fill('1000')
    await checkPrice('Vue', '단가 변경', '1100', '1000')
    await price(pub, '28,060')
    await checkPrice('Vue', '단가 조회', '1000', '1000')
    await shot(editor, 'pricing-read', 390)
    await price(me, '28,360')
    await text(me, id)
    // One unchanged URL, browser and reader. Only the host changes its
    // authentication context. Old private rows must disappear before reuse.
    const same = visitor.url()
    const rebind = async (key) => {
      app.authorize(key)
      await text(visitor, '접근 권한이 변경되었습니다. 다시 열어 주세요.')
      assert.equal(await visitor.locator('td,dd,#actions input,#actions button').count(), 0)
      await visitor.reload()
      await visitor.locator('#react [data-revision]').waitFor()
      assert.equal(visitor.url(), same)
    }
    await rebind('personal')
    await button(visitor, save).waitFor()
    await price(visitor, '19,060')
    await click(visitor, save)
    await visitor.locator('[data-field=receiptId]').waitFor()
    await rebind('purchasing')
    await text(visitor, '공급사')
    assert.equal(await visitor.locator('[data-field=receiptId]').count(), 0)
    assert.equal(await button(visitor, save).count(), 0)
    await rebind('pricing')
    await button(visitor, '단가 변경').waitFor()
    assert.equal(await visitor.locator('[data-field=totalKrw]').count(), 0)
    await rebind('published')
    await price(visitor, '28,060')
    assert.equal(await visitor.locator('#actions form').count(), 0)
    assert.equal(await visitor.locator('[data-field=vendorId]').count(), 0)
    block = true
    await click(me, '견적 계산')
    await started.promise
    app.revoke('personal')
    await text(me, '접근 권한이 변경되었습니다. 다시 열어 주세요.')
    release.resolve()
    await click(me, 'Vue')
    assert.equal(await me.locator('td,dd,#actions input,#actions button').count(), 0)
    assert.equal(app.calls.account.filter((e) => e.action === 'press.save').length, 2)
    assert.equal(opened.length, 9)
    // The closing stream may abort the in-flight fetch before its HTTP 403 arrives.
    for (const type of ['console', '403']) assert.ok(denials.filter((v) => v === type).length <= 1)
    assert.deepEqual(failures, [])
    assert.deepEqual(warnings, [])
    results.push({
      name,
      target,
      bindings: names.length,
      opens: opened.length,
      delivery: 'WebSocket',
      commands: 'POST',
      sameUrlRebindings: 4,
      bundleBytes: bundles[0].length,
      switchExtraReads: 0,
      pricing,
      widths: [1360, 390, 320],
      quote: [28060, 28360],
      receipt: 28360,
      revertedPublic: 28060,
      savedReceipts: 2,
      revoked: true,
      denials,
      audits,
      failures,
      warnings,
    })
  } catch (e) {
    console.error(name, failures, warnings)
    throw e
  } finally {
    release.resolve()
    await browser.close()
    await app.close()
  }
}
console.log(JSON.stringify({ ok: true, results }))
