import assert from 'node:assert/strict'
import { until } from './helper.mjs'

const choose = (p, key) => p.getByLabel('화면 방식').selectOption(key)
const wait = (p, mode) =>
  p
    .locator('main[data-renderer=' + mode + '] article')
    .first()
    .waitFor()
const attach = async (p, mode) => {
  await choose(p, mode)
  await wait(p, mode)
}
const work = (p, sku) => p.locator('article[data-sku=' + sku + ']')
const action = (p, sku) => work(p, sku).locator('button')
const confirmed = (p, sku) => work(p, sku).locator('button[aria-pressed=true]').waitFor()
const total = (p, n) => p.getByText('총 ' + n + '명 참여', { exact: true }).waitFor()
const captured = async (p) =>
  p.evaluate(() => ({
    ...Object.fromEntries(
      [...document.querySelectorAll('article')].map((a) => [
        a.dataset.sku,
        Number(a.innerText.match(/(\d+)표/)?.[1]),
      ]),
    ),
    selected: document.querySelector('article:has(button[aria-pressed=true])')?.dataset.sku ?? null,
    busy: document.querySelector('main').getAttribute('aria-busy') === 'true',
    enabled: document.querySelectorAll('article button:enabled').length,
  }))
const seq = async (p) => Number((await p.locator('#round').textContent()).split(' ').at(-1))

// All four real combinations of native/Worker and WS/SSE, reusing the
// same live account and task while a UI is off, reattached or replaced.
export async function switchScreens({
  app,
  pages,
  a,
  b,
  c,
  aWorker,
  bWorker,
  host,
  wall,
  audit,
  desktop,
  button,
  state,
  visible,
  hold,
}) {
  const four = [a, aWorker, bWorker, c]
  const sources = () => app.events.filter((e) => e.type === 'source' && e.opened).length
  const active = sources()
  assert.ok(active >= pages.length)
  const urls = four.map((p) => p.url())
  const workers = [aWorker.workers()[0], bWorker.workers()[0]]
  await button(host, '다음 회차 열기').click()
  await state(pages, [0, 0, 0], [0, 0, 0])
  const baseline = await Promise.all(
    four.map(async (p) => {
      await choose(p, 'off')
      await visible(p, '화면 구독 0개')
      assert.equal(await p.locator('main article').count(), 0)
      assert.equal(await p.locator('#inspect').isDisabled(), true)
      return seq(p)
    }),
  )
  await action(b, 'sun').click()
  await state([b, wall], [0, 0, 1], [0, 0, 100])
  const idle = await Promise.all(
    four.map(async (p, i) => {
      await p.waitForFunction(
        (prev) => Number(document.querySelector('#round').textContent.split(' ').at(-1)) > prev,
        baseline[i],
      )
      assert.equal(await p.locator('#voters').textContent(), '화면 구독 0개')
      assert.equal(await p.locator('main article').count(), 0)
      assert.doesNotMatch(await p.locator('main').innerText(), /오후의 온도|1표/)
      return { before: baseline[i], after: await seq(p) }
    }),
  )
  await audit(a, 'detached')
  await audit(aWorker, 'detached-mobile', { width: 320, height: 640 })
  const first = await Promise.all(
    four.map(async (p, i) => {
      // Observe the first frame with any choices after reattachment. A later
      // correction cannot hide a transient rendering of the earlier 0 votes.
      await p.evaluate(() => {
        window.firstVisible = new Promise((resolve) => {
          function inspect() {
            const el = document.querySelector('main article[data-sku=sun]')
            if (el) resolve(el.innerText)
            else requestAnimationFrame(inspect)
          }
          requestAnimationFrame(inspect)
        })
      })
      if (i === 0) await button(p, 'Vue 목록').click()
      else await choose(p, i % 2 ? 'dom' : 'vue')
      await wait(p, i % 2 ? 'dom' : 'vue')
      const displayed = await p.evaluate(() => window.firstVisible)
      assert.match(displayed, /1표/)
      return captured(p)
    }),
  )
  for (const [i, v] of first.entries())
    assert.deepEqual(v, {
      blue: 0,
      coast: 0,
      sun: 1,
      selected: i === 2 ? 'sun' : null,
      busy: false,
      enabled: i === 2 ? 2 : 3,
    })
  await audit(a, 'vote-vue')
  await audit(a, 'vote-vue-laptop', { width: 1280, height: 720, run: false })
  await audit(a, 'vote-vue-mobile', { width: 390, height: 844 })
  await audit(a, 'vote-vue-small', { width: 320, height: 640, run: false })
  await audit(aWorker, 'vote-dom-small', { width: 320, height: 640 })
  await audit(aWorker, 'vote-dom')
  await a.setViewportSize(desktop)
  const held = hold()
  try {
    await action(a, 'blue').click()
    await until(() => held.submitted, 'hold real Vue vote response')
    await attach(a, 'dom')
    await confirmed(a, 'blue')
    assert.deepEqual(await captured(a), {
      blue: 1,
      coast: 0,
      sun: 1,
      selected: 'blue',
      busy: true,
      enabled: 0,
    })
    await action(c, 'coast').click()
    await total(a, 3)
    await attach(a, 'react')
    await confirmed(a, 'blue')
    assert.deepEqual(await captured(a), {
      blue: 1,
      coast: 1,
      sun: 1,
      selected: 'blue',
      busy: true,
      enabled: 0,
    })
    assert.equal(app.db().Receipts.length, 23)
  } finally {
    held.release()
  }
  await a.locator('main[aria-busy=false] button.select:enabled').first().waitFor()
  assert.deepEqual(await captured(a), {
    blue: 1,
    coast: 1,
    sun: 1,
    selected: 'blue',
    busy: false,
    enabled: 2,
  })
  await attach(a, 'dom')
  await action(a, 'coast').click()
  await confirmed(a, 'coast')
  await attach(a, 'react')
  await confirmed(a, 'coast')
  await action(aWorker, 'sun').focus()
  await action(bWorker, 'coast').click()
  await state([wall, a, bWorker], [0, 3, 0], [0, 100, 0])
  assert.ok(await action(aWorker, 'sun').evaluate((n) => document.activeElement === n))
  await action(aWorker, 'blue').click()
  await state([wall, a, bWorker], [1, 2, 0], [33, 67, 0])
  await confirmed(aWorker, 'blue')
  await button(host, '지금 마감').click()
  for (const p of four) {
    await visible(p, '투표 결과')
    assert.equal(await p.locator('article button:visible').count(), 0)
    assert.equal(await work(p, 'coast').getByText(/1위/).count(), 1)
  }
  assert.equal(app.db().Receipts.length, 27)
  assert.deepEqual(app.db().Votes, { seoyun: 'blue', daon: 'coast', seoyeon: 'coast' })
  assert.deepEqual(
    four.map((p) => p.url()),
    urls,
  )
  assert.equal(sources(), active)
  assert.equal(aWorker.workers()[0], workers[0])
  assert.equal(bWorker.workers()[0], workers[1])
  await choose(aWorker, 'off')
  await visible(aWorker, '화면 구독 0개')
  return {
    detached: idle,
    first,
    additionalSources: sources() - active,
    extraWrites: app.db().Receipts.length - 27,
    held: { receipt: 2, latest: 3 },
  }
}
export async function resumeRevoked(p) {
  await p.getByText(/순번 0$/).waitFor()
  assert.equal(await p.locator('.status').innerText(), '연결 종료')
  assert.match(await p.locator('.detached p').innerText(), /연결이 끝나/)
  await choose(p, 'vue')
  await p.locator('main .wait').waitFor()
  assert.equal(await p.locator('main article').count(), 0)
  assert.equal(await p.locator('main button').count(), 0)
}
