// Lose the first write after Go commits it. Keep the browser alive and
// observe the actual DOM and the independent Go file from a second account.
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { launch } from '../../scripts/browser.mjs'
import { root } from '../../node/paths.mjs'
import { demo, until, send, row } from './helper.mjs'
const pkg = JSON.parse(execFileSync(root + 'kkwari', ['pack', 'gallery'], { encoding: 'utf8' }))
const trials = []
const delays = async (page) =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
const selected = (page, sku) =>
  page.locator('article[data-sku="' + sku + '"] button[aria-pressed=true]').waitFor()
async function run(browser, name, engine, transport) {
  const gate = Promise.withResolvers()
  let stored = false,
    cleanup
  const app = await demo(
    { after: (fn) => (cleanup = fn) },
    {
      headless: false,
      pkg,
      upstream: transport,
      intercept({ actor, action }) {
        if (actor === 'seoyun' && action === 'gallery.cast' && !stored) {
          stored = true
          return gate.promise
        }
      },
    },
  )
  const page = await browser.newPage({ locale: 'ko-KR', viewport: { width: 1280, height: 820 } })
  page.setDefaultTimeout(6900)
  const issues = []
  const statuses = []
  const actorCount = () => app.count('seoyun') + app.countPorts('seoyun')
  const requests = () =>
    app.events.filter((e) => e.type === 'request' && e.action === 'gallery.cast').map((e) => e.actor)
  const opens = () => app.events.filter((e) => e.type === 'source' && e.actor === 'seoyun' && e.opened).length
  page.on('pageerror', (e) => issues.push(e.message))
  page.on('console', (m) => {
    if (['error', 'warning'].includes(m.type())) issues.push(m.text().slice(0, 150))
  })
  page.on('response', (r) => {
    if (r.status() >= 400) statuses.push([new URL(r.url()).pathname, r.status()])
  })
  try {
    const peer = await app.connect('daon', transport === 'ws' ? 'sse' : 'ws')
    const url =
      app.urls.seoyun + '/vote?transport=' + transport + (engine === 'worker' ? '&engine=worker' : '')
    await page.goto(url)
    const act = (sku) => page.locator('article[data-sku=' + sku + '] button')
    await page.getByText('총 0명 참여', { exact: true }).waitFor()
    await act('blue').waitFor()
    assert.equal(!!page.workers().length, engine === 'worker')
    assert.equal(actorCount(), 1)
    await page.evaluate(() => {
      const frames = []
      const read = () => {
        const view = document.querySelector('main')
        const label = document.querySelector('.status').textContent
        const v = [
          label,
          view.dataset.sequence || '',
          view.getAttribute('aria-busy') === 'true',
          view.querySelectorAll('article button:enabled').length,
          document.querySelector('#voters').textContent,
          view.querySelector('article:has(button[aria-pressed=true])')?.dataset.sku ?? null,
        ]
        if (String(v) !== String(frames.at(-1))) frames.push(v)
      }
      new MutationObserver(read).observe(document.querySelector('#app'), {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      })
      read()
      window.sample = () => frames
    })
    await act('blue').click()
    await until(() => stored && row(peer)?.total === 1, 'Go commit observed')
    const db = app.db()
    assert.deepEqual(db.Votes, { seoyun: 'blue' })
    assert.equal(db.Receipts.length, 1)
    await page.locator('main[aria-busy=true]').waitFor()
    assert.equal(await page.locator('main article button:enabled').count(), 0)
    app.disconnect('seoyun')
    await send(peer, 'cast', { sku: 'coast' })
    await page.getByText('총 2명 참여', { exact: true }).waitFor()
    await selected(page, 'blue')
    await page.getByText(/요청 결과를 확인하지 못했습니다/).waitFor()
    assert.equal(app.db().Receipts.length, 2)
    assert.equal(row(peer).choice, 'coast')
    assert.equal(actorCount(), 1)
    assert.equal(opens(), 2)
    gate.resolve()
    await delays(page)
    await page.locator('#inspect').click()
    const body = await page.locator('dialog tbody').innerText()
    assert.match(body, /재연결/)
    assert.doesNotMatch(body, /완료/)
    await page.locator('#dismiss').click()
    const frames = await page.evaluate(() => window.sample())
    assert.ok(frames.some((x) => x[0] === '재연결 중'))
    for (const [label, seq, busy, enabled, total, choice] of frames) {
      if (label === '재연결 중')
        assert.deepEqual([seq, busy, enabled, total, choice], ['', false, 0, '집계 대기', null])
      if (busy) assert.equal(enabled, 0, 'all controls disabled in the same DOM update')
      if (seq === '3') assert.equal(choice, 'blue', 'header and own selection in one DOM update')
    }
    const latest = frames.findIndex((x) => x[1] === '3')
    assert.ok(latest > 0)
    assert.ok(frames.slice(latest).every((x) => x[1] === '3' && x[4] === '총 2명 참여'))
    await page.locator('.alert button').click()
    await page.getByLabel('화면 방식').selectOption('vue')
    await page.locator('main[data-renderer=vue]').waitFor()
    await selected(page, 'blue')
    await act('coast').click()
    await selected(page, 'coast')
    await page.locator('main[aria-busy=false]').waitFor()
    await until(() => row(peer)?.works[1].votes === 2, 'two committed votes')
    const final = app.db()
    assert.deepEqual(final.Votes, { seoyun: 'coast', daon: 'coast' })
    assert.equal(final.Receipts.length, 3)
    assert.deepEqual(requests(), ['seoyun', 'daon', 'seoyun'])
    assert.equal(opens(), 2)
    assert.equal(await page.locator('.alert').isVisible(), false)
    assert.equal(page.url(), url)
    await page.getByLabel('화면 방식').selectOption('dom')
    await page.locator('main[data-renderer=dom]').waitFor()
    await selected(page, 'coast')
    const displayed = await page.evaluate(() => window.sample())
    assert.ok(displayed.some((x) => x[1] === '3' && x[2]))
    for (const [, seq, busy, enabled, total, choice] of displayed) {
      if (busy) assert.equal(enabled, 0, 'no half-applied busy state')
      if (!seq) continue
      assert.equal(total, '총 ' + Math.min(Number(seq) - 1, 2) + '명 참여')
      assert.equal(choice, seq === '1' ? null : seq === '4' ? 'coast' : 'blue')
      if (!busy) assert.equal(enabled, seq === '1' ? 3 : 2)
    }
    assert.deepEqual(displayed.at(-1), ['연결됨', '4', false, 2, '총 2명 참여', 'coast'])
    await page.close()
    await until(() => actorCount() === 0, 'old and current source closed')
    assert.deepEqual(issues, [])
    assert.deepEqual(statuses, [])
    console.error(name, engine, transport, '1 write, reconnect, 2 votes, change in Vue, no duplicate')
    return {
      name,
      version: browser.version(),
      engine,
      transport,
      requests: requests(),
      sources: opens(),
      receipts: final.Receipts.length,
      votes: final.Votes,
      frames: displayed,
      issues,
      statuses,
    }
  } catch (e) {
    console.error(
      engine,
      transport,
      issues,
      statuses,
      JSON.stringify(await page.evaluate(() => window.sample?.()).catch(() => null)),
      e.message.slice(0, 130),
    )
    throw e
  } finally {
    gate.resolve()
    await page.close()
    await cleanup()
  }
}
for (const name of (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')) {
  const browser = await launch(name)
  try {
    for (const where of ['native', 'worker'])
      for (const via of ['ws', 'sse']) trials.push(await run(browser, name, where, via))
  } finally {
    await browser.close()
  }
}
console.log(JSON.stringify({ ok: true, trials }))
