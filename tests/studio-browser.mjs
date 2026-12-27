// Real HTTP documents and framework runtimes. Only request headers change
// during navigation. No response interception or UI code is substituted.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { launch } from '../scripts/browser.mjs'
import { start } from '../server/main.mjs'
import { startCatalogue, spawnCatalogue } from '../server/catalogue.mjs'
import { delayedEnd } from './studio-tail.mjs'
import { checkBindings } from './studio-bindings.mjs'

const shots = process.env.KKWARI_STUDIO_SCREENSHOTS
const report = { ok: false, browsers: [] }
if (shots) mkdirSync(shots, { recursive: true })
const initial = {
  copies: 101,
  inks: 2,
  sheets: 61,
  impressions: 122,
  packs: 2,
  vendorId: 'a',
  printKrw: 15760,
  inkKrw: 3300,
  totalKrw: 19060,
}
const changed = {
  copies: 201,
  inks: 2,
  sheets: 111,
  impressions: 222,
  packs: 3,
  vendorId: 'b',
  printKrw: 23760,
  inkKrw: 4300,
  totalKrw: 28060,
}
for (const name of (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')) {
  let pending,
    drop = false
  const service = await startCatalogue({
    beforeRequest(req) {
      if (pending && req.action === 'press.estimate') return pending.promise
    },
    afterCommit(res) {
      if (drop) {
        drop = false
        res.destroy()
      }
    },
  })
  const app = await start(0, { studio: service.connection })
  const browser = await launch(name)
  const url = app.url + '/studio'
  const result = { name, version: browser.version(), responses: [], cases: [], problems: [] }
  const projections = {}
  const snapshot = async (page, view) => ({
    view,
    trace: await page.locator('.history li').evaluateAll((items) =>
      items.map((item) => {
        const [revision, phase, request, delay] = [...item.children].map((e) => e.textContent)
        return {
          revision: Number(revision),
          phase,
          request: request === '—' ? null : request,
          afterMs: delay === '' ? null : Number.parseInt(delay, 10),
        }
      }),
    ),
  })
  const watch = (page) => {
    page.setDefaultTimeout(5500)
    page.on('pageerror', (e) => result.problems.push(e.message))
    page.on('console', (m) => {
      if (['error', 'warning'].includes(m.type())) result.problems.push(m.text().slice(0, 240))
    })
    page.on('response', (res) => {
      if (res.status() >= 400) result.problems.push(res.status() + ' ' + res.url())
    })
  }
  try {
    const page = await browser.newPage({ viewport: { width: 992, height: 793 } })
    watch(page)
    const shot = async (label) => {
      // WebKit's capture helper injects inline CSS into the document. Keep
      // strict CSP and observe its real console unmodified during that pass.
      if (shots && name === 'chromium') {
        await page.mouse.move(1, 1)
        await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)))
        await page.screenshot({
          path: join(shots, name + '-' + label + '.png'),
          caret: 'initial',
          fullPage: true,
        })
      }
    }
    const click = (label) => page.getByRole('button', { name: label, exact: true }).click()
    const ready = (renderer) =>
      page.locator('html[data-ready=true][data-renderer=' + renderer + '] main [data-revision]').waitFor()
    const phase = (expected) =>
      page.waitForFunction((v) => document.querySelector('#phase')?.textContent === v, expected)
    const copies = page.getByRole('spinbutton', { name: '인쇄 부수' })
    const amount = async (text) => page.locator('.total').filter({ hasText: text }).waitFor()
    const expectLayout = async () => {
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      assert.equal(await page.locator('aside').isVisible(), false)
      assert.equal(await page.locator('vite-error-overlay, nextjs-portal').count(), 0)
    }
    let ua
    await page.route(url, (route) =>
      route.continue({ headers: { ...route.request().headers(), 'user-agent': ua } }),
    )
    const resources = []
    page.on('request', (request) => resources.push(new URL(request.url()).pathname))
    const open = async (agent, renderer) => {
      ua = agent
      resources.length = 0
      const n = service.calls.length
      const res = await page.goto(url)
      assert.equal(page.url(), url)
      assert.equal(res.status(), 200)
      assert.equal(res.headers()['x-relay-renderer'], renderer)
      assert.match(res.headers().vary, /User-Agent/)
      result.responses.push({ agent, path: '/studio', renderer, type: res.headers()['content-type'] })
      if (renderer === 'json') {
        const state = await res.json()
        assert.deepEqual(state.view.estimate, initial)
        assert.deepEqual(state.view.actions, ['press.estimate', 'press.save'])
        assert.ok(!resources.some((s) => s.endsWith('.mjs')))
        const agentResponse = await page.request.post(app.url + state.send, {
          headers: { 'user-agent': agent },
          data: {
            token: state.token,
            event: {
              type: 'dispatch',
              stamp: state.view.stamp,
              action: 'press.estimate',
              input: { copies: 201, inks: 2 },
            },
          },
        })
        assert.equal(agentResponse.status(), 200)
        const frames = (await agentResponse.text())
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line))
        assert.deepEqual(frames.pop(), { done: true })
        const { stamp, ...view } = frames.at(-1).view
        assert.equal(stamp.generation, state.view.stamp.generation)
        projections.agent = { view, trace: [...state.trace, ...frames.map((f) => f.trace)] }
        await page.request.post(app.url + state.close, { data: { token: state.token } })
        return
      }
      await ready(renderer)
      assert.equal(await copies.getAttribute('min'), '1')
      assert.equal(await copies.getAttribute('max'), '10000')
      assert.deepEqual(
        await page.locator('input[name=inks]').evaluateAll((nodes) => nodes.map((n) => n.value)),
        ['1', '2', '3', '4'],
      )
      assert.equal(await page.title(), '인쇄 견적 · kkwari')
      assert.equal(await page.locator('h1').textContent(), '인쇄 조건')
      assert.ok(await page.locator(renderer === 'react' ? 'dl.costs' : 'table').isVisible())
      await amount('19,060원')
      assert.equal(service.calls.length, n + 1, 'SSR and hydration caused a duplicate request')
      const other = renderer === 'vue' ? 'react' : 'vue'
      assert.ok(resources.includes('/studio-ui/' + renderer + '.mjs'))
      assert.ok(!resources.includes('/studio-ui/' + other + '.mjs'))
      await expectLayout()
    }
    // Reuse one browser tab and the exact same URL for every client.
    for (const ui of ['react', 'vue']) {
      await open(ui === 'react' ? 'Kkwari-React/1' : 'Kkwari-Vue/1', ui)
      await shot(ui)
      await copies.fill('201')
      await page.getByText('바뀐 조건으로', { exact: false }).waitFor()
      assert.equal(await copies.inputValue(), '201', ui + ' lost its first edit during render')
      assert.equal(await page.getByRole('button', { name: '견적 보관' }).isEnabled(), false)
      await click('견적 계산')
      await amount('28,060원')
      await phase('pressReady')
      assert.equal(await copies.inputValue(), '201')
      await click('JSON')
      await ready('json')
      if (ui === 'react') await shot('json')
      const projection = JSON.parse(await page.locator('pre').textContent())
      projections[ui + '-server'] = await snapshot(page, projection)
      assert.deepEqual(projection.estimate, changed)
      assert.equal(Object.hasOwn(projection, 'stamp'), false)
      assert.deepEqual(projection.actions, ['press.estimate', 'press.save'])
      const count = service.calls.length
      for (const next of ['Vue', 'React', 'Vue', 'React', ui === 'vue' ? 'Vue' : 'React']) {
        await click(next)
        await ready(next.toLowerCase())
        await amount('28,060원')
        assert.equal(await copies.inputValue(), '201')
      }
      assert.equal(service.calls.length, count, 'remount issued another effect')
      await click('한 부 줄이기')
      assert.equal(await copies.inputValue(), '200')
      await page.getByText('1도', { exact: true }).click()
      assert.ok(await page.getByRole('radio', { name: '1도' }).isChecked())
      await click('견적 계산')
      // 105 sheets at one ink, two packs of ink incl. shipping
      await amount('18,900원')
      drop = true
      await click('견적 보관')
      await phase('pressSaved')
      await page.getByText('보관 완료', { exact: false }).waitFor()
      assert.deepEqual(
        service.calls.slice(-2).map((x) => x.action),
        ['press.save', 'press.status'],
      )
      assert.equal(await page.locator('.history li').filter({ hasText: 'pressUnknown' }).count(), 1)
      await click('보관 결과 확인')
      await phase('pressSaved')
      await page.getByText('보관 완료', { exact: false }).waitFor()
      result.cases.push(ui + ' hydration, first edit, mixed remounts, save, lost socket and status')
    }
    await open('Kkwari-Agent/1', 'json')
    await open('Mozilla/5.0 Mobile', 'vue')
    await page.setViewportSize({ width: 390, height: 844 })
    await expectLayout()
    await shot('vue-mobile')
    await click('React')
    await ready('react')
    await expectLayout()
    await shot('react-mobile')
    // Keep the upstream blocked until a completely different framework is mounted.
    pending = Promise.withResolvers()
    await copies.fill('201')
    await click('견적 계산')
    await phase('pressLoading')
    await click('Vue')
    await ready('vue')
    await page.getByText('가격표 조회 중…').waitFor()
    assert.ok(!(await copies.isEnabled()))
    pending.resolve()
    pending = null
    await amount('28,060원')
    await page.getByText('실행 기록', { exact: false }).first().click()
    assert.equal(await page.locator('.history li').count(), 5)
    await expectLayout()
    await shot('swapped')
    await copies.fill('10000')
    await page.getByText('4도', { exact: true }).click()
    await click('견적 계산')
    await phase('pressUnavailable')
    await page.getByText('잉크 재고가 부족', { exact: false }).waitFor()
    assert.equal(await page.locator('.total').count(), 0)
    await click('React')
    await ready('react')
    assert.equal(await copies.inputValue(), '10000')
    assert.ok(await page.getByRole('radio', { name: '4도' }).isChecked())
    await copies.fill('101')
    await page.getByText('2도', { exact: true }).click()
    await click('견적 계산')
    await amount('19,060원')
    for (const width of [320, 375, 696, 730, 731, 768, 991, 1280, 1440]) {
      await page.setViewportSize({ width, height: 840 })
      for (const next of ['Vue', 'JSON', 'React']) {
        await click(next)
        await ready(next.toLowerCase())
        await expectLayout()
      }
    }
    result.cases.push(
      'one tab, fixed URL, three user agents',
      'renderer swap before API reply',
      'out-of-stock and recovery',
      'responsive changes at 10 widths',
    )
    for (const agent of ['Relay-React/1', 'Relay-Vue/1']) {
      const noJS = await browser.newPage({ javaScriptEnabled: false, userAgent: agent })
      watch(noJS)
      await noJS.goto(url)
      assert.equal(await noJS.locator('.total').innerText(), '19,060원')
      assert.equal(await noJS.locator('main').getAttribute('inert'), '')
      await noJS.close()
    }
    result.cases.push('two server-rendered documents with JavaScript disabled')
    for (const renderer of ['react', 'vue']) {
      const worker = await browser.newPage({
        userAgent: renderer === 'react' ? 'Relay-React/1' : 'Relay-Vue/1',
      })
      watch(worker)
      const hops = []
      worker.on('request', (r) => hops.push(new URL(r.url()).pathname))
      const before = service.calls.length
      const task = worker.waitForEvent('worker')
      await worker.goto(url + '?engine=worker')
      assert.ok((await task).url().endsWith('/studio-ui/worker.mjs'))
      await worker.locator('html[data-ready=true][data-renderer=' + renderer + '] .total').waitFor()
      assert.equal(await worker.locator('.total').innerText(), '19,060원')
      assert.equal(service.calls.length, before + 1)
      const amount = worker.getByRole('spinbutton', { name: '인쇄 부수' })
      await amount.fill('0201')
      await worker.getByRole('button', { name: '견적 계산' }).click()
      await worker.getByRole('alert').filter({ hasText: 'copies' }).waitFor()
      assert.equal(service.calls.length, before + 1, 'invalid draft reached backend')
      await amount.fill('201')
      await worker.getByRole('button', { name: '견적 계산' }).click()
      await worker.getByText('28,060원').waitFor()
      assert.equal(await worker.getByRole('alert').isVisible(), false)
      await worker.getByRole('button', { name: 'JSON' }).click()
      const state = JSON.parse(await worker.locator('pre').textContent())
      projections[renderer + '-worker'] = await snapshot(worker, state)
      assert.deepEqual(state.estimate, changed)
      assert.deepEqual(state.actions, ['press.estimate', 'press.save'])
      await worker.getByRole('button', { name: renderer === 'react' ? 'Vue' : 'React' }).click()
      await worker.getByText('28,060원').waitFor()
      drop = true
      await worker.getByRole('button', { name: '견적 보관' }).click()
      await worker.getByText('보관 완료', { exact: false }).waitFor()
      assert.ok(!hops.includes('/studio/send'))
      assert.deepEqual(
        service.calls.slice(before).map((x) => x.action),
        ['press.estimate', 'press.estimate', 'press.save', 'press.status'],
      )
      const phases = await worker.locator('.history li span:nth-child(2)').allTextContents()
      assert.deepEqual(phases, [
        'blank',
        'pressLoading',
        'pressReady',
        'pressLoading',
        'pressReady',
        'pressSaving',
        'pressUnknown',
        'pressSaved',
      ])
      result.cases.push(renderer + ' Worker, quote, renderer change, single SQLite write and recovery')
      await worker.close()
    }
    assert.equal(Object.keys(projections).length, 5)
    for (const [channel, data] of Object.entries(projections)) {
      assert.deepEqual(data, projections.agent, channel)
      assert.deepEqual(data.view.estimate, changed)
      assert.deepEqual(
        data.trace.map((r) => r.phase),
        ['blank', 'pressLoading', 'pressReady', 'pressLoading', 'pressReady'],
      )
      assert.deepEqual(
        data.trace.filter((r) => r.request).map((r) => r.request),
        ['press.estimate', 'press.estimate'],
      )
    }
    result.equivalence = { channels: Object.keys(projections), ...projections.agent }
    const dual = await browser.newPage()
    watch(dual)
    result.bindings = await checkBindings(dual, url, service)
    const tail = await delayedEnd(app.url)
    try {
      const delayed = await checkBindings(dual, tail.url, service)
      assert.equal(tail.deliveries.length, 2)
      assert.deepEqual(delayed, result.bindings)
      result.delayedBindings = { ...delayed, tailMs: tail.deliveries }
    } finally {
      await tail.close()
    }
    await dual.close()
    result.cases.push('simultaneous React + Vue, frozen snapshots, stale commands and complete unsubscribe')
    // Use an independent service process for this role. Changing UA or
    // switching framework must never reveal a write action.
    const dir = mkdtempSync(join(tmpdir(), 'kkwari-high-'))
    const file = join(dir, 'db.sqlite')
    const publicService = await spawnCatalogue({ scope: 'public', file })
    const reader = await start(0, { studio: publicService.connection })
    const db = new DatabaseSync(file)
    try {
      for (const [agent, engine] of [
        ['Relay-Vue/1', ''],
        ['Relay-React/1', '?engine=worker'],
      ]) {
        const publicUI = await browser.newPage({ userAgent: agent })
        watch(publicUI)
        await publicUI.goto(reader.url + '/studio' + engine)
        await publicUI.locator('html[data-ready=true] .total').waitFor()
        for (const view of ['React', 'Vue', 'JSON']) {
          await publicUI.getByRole('button', { name: view, exact: true }).click()
          await publicUI
            .locator('html[data-renderer=' + view.toLowerCase() + '] main [data-revision]')
            .waitFor()
          assert.equal(await publicUI.getByRole('button', { name: '견적 보관' }).count(), 0)
        }
        const state = JSON.parse(await publicUI.locator('pre').textContent())
        assert.deepEqual(state.estimate, initial)
        assert.deepEqual(state.actions, ['press.estimate'])
        // Exercise the maximum permitted price against a live change of stock.
        db.exec("UPDATE offers SET inventory=201, unitKrw=10000000, deliveryKrw=1000000 WHERE vendorId='d'")
        await publicUI.getByRole('button', { name: 'React' }).click()
        await publicUI.getByRole('spinbutton').fill('10000')
        await publicUI.getByText('4도', { exact: true }).click()
        await publicUI.getByRole('button', { name: '견적 계산' }).click()
        await publicUI.getByText('2,012,216,800원', { exact: true }).waitFor()
        for (const width of [320, 731, 992]) {
          await publicUI.setViewportSize({ width, height: 844 })
          for (const view of ['Vue', 'React']) {
            await publicUI.getByRole('button', { name: view, exact: true }).click()
            await publicUI.locator('html[data-renderer=' + view.toLowerCase() + '] .total').waitFor()
            const clipped = await publicUI.evaluate(() =>
              [
                document.documentElement,
                ...document.querySelectorAll('main strong,main td,main dd,main section'),
              ]
                .filter((el) => el.scrollWidth > el.clientWidth + 1)
                .map((el) => el.tagName),
            )
            assert.deepEqual(clipped, [], view + ' price overflow ' + width)
            if (shots && width === 320 && name === 'chromium' && !engine) {
              await publicUI.mouse.move(1, 1)
              await publicUI.screenshot({
                path: join(shots, 'chromium-' + view.toLowerCase() + '-maximum.png'),
                fullPage: true,
                caret: 'initial',
              })
            }
          }
        }
        db.exec("UPDATE offers SET inventory=0, unitKrw=10, deliveryKrw=0 WHERE vendorId='d'")
        await publicUI.close()
      }
      result.cases.push('read-only role in a separate service process, both engines, multiple renderers')
      result.cases.push('SQLite repricing at 201 packs and maximum unit price, 320, 731 and 992 px')
    } finally {
      db.close()
      await reader.close()
      await publicService.close()
      rmSync(dir, { recursive: true, force: true })
    }
    assert.deepEqual(result.problems, [])
    report.browsers.push(result)
    console.error(
      name + ' ' + result.version + ' PASS · ' + result.responses.map((r) => r.renderer).join(' → '),
    )
  } catch (e) {
    console.error(result.problems)
    throw e
  } finally {
    pending?.resolve()
    await browser.close()
    await app.close()
    await service.close()
  }
}
report.ok = true
console.log(JSON.stringify(report, null, 2))
