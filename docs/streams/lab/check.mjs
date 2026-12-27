// Use the same page as manual testing. All changes are made through visible
// controls. The independent Go observer reads the temporary, committed file.
import assert from 'node:assert/strict'
import { readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { launch } from '../../../scripts/browser.mjs'
import { until } from '../../../tests/realtime/helper.mjs'
import { startLab } from './server.mjs'
const out = process.env.KKWARI_SCREENSHOTS
if (out) mkdirSync(out, { recursive: true })
const axe = readFileSync('node_modules/axe-core/axe.min.js', 'utf8')
const names = (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')
const results = []
const events = []
const lab = await startLab({ inspect: (row) => events.push(row) })
const issued = () => events.filter((x) => x.event === 'ready').length

const has = (p, key, s) =>
  p.waitForFunction(([k, x]) => document.getElementById(k).textContent.trim() === x, [key, s], {
    timeout: 9800,
  })
const desktop = { width: 1536, height: 1024 }
const mobile = { width: 390, height: 844 }
const cases = [
  ['ws', 'attached', desktop],
  ['sse', 'attached', mobile],
  ['ws', 'detach', desktop],
  ['sse', 'detach', mobile],
  ['ws', 'replace', mobile],
]
try {
  for (const name of names) {
    const browser = await launch(name)
    const issues = [],
      audits = []
    events.length = 0
    async function open([transport, mode, viewport]) {
      const p = await browser.newPage({ viewport, locale: 'ko-KR' })
      const stats = { transport, mode, ws: 0, sse: 0, submitted: 0, accepted: 0 }
      p.setDefaultTimeout(9000)
      p.on('pageerror', (e) => issues.push(e.message))
      p.on('console', (m) => {
        if (['error', 'warning'].includes(m.type())) issues.push([m.type(), m.text().slice(0, 150)])
      })
      p.on('request', (req) => {
        assert.equal(new URL(req.url()).origin, lab.url)
        if (req.url().endsWith('/view/stream')) stats.sse++
        if (req.url().endsWith('/view/intent')) stats.submitted++
      })
      p.on('response', (r) => {
        if (r.status() >= 400) issues.push([new URL(r.url()).pathname, r.status()])
        if (r.url().endsWith('/view/intent') && r.status() === 202) stats.accepted++
      })
      p.on('websocket', (socket) => {
        stats.ws++
        socket.on('framesent', () => stats.submitted++)
      })
      const response = await p.goto(lab.url + '/?transport=' + transport)
      assert.equal(response.status(), 200)
      await has(p, 'latest', '1표')
      assert.equal(await p.locator('#vote').isEnabled(), true)
      assert.equal(await p.locator('#via').inputValue(), transport)
      await p.evaluate(axe)
      await p.evaluate(() => {
        const observations = []
        const poll = () => {
          let latest = document.getElementById('latest').textContent
          let receipt = document.getElementById('receipt').textContent
          let unlocked = !document.getElementById('vote').disabled
          const row = [latest, receipt, unlocked]
          if (String(observations.at(-1)) !== String(row)) observations.push(row)
        }
        const watch = new MutationObserver(poll)
        watch.observe(document.querySelector('main'), {
          attributes: true,
          subtree: true,
          childList: true,
          characterData: true,
        })
        poll()
        window.traceLab = () => observations
      })
      return { p, stats }
    }
    async function shot(p, id) {
      if (out && name === 'chromium')
        await p.screenshot({ path: join(out, 'lab-' + id + '.png'), fullPage: true })
    }
    async function layout(p, viewport, inspect = false) {
      await p.setViewportSize(viewport)
      const details = await p.evaluate(async (inspect) => {
        await document.fonts.ready
        const a = inspect ? await window.axe.run(document) : { violations: [] }
        const r = document.querySelector('main').getBoundingClientRect()
        const controls = [...document.querySelectorAll('button,select,h1,h2,dd,strong,td,p,.title')]
        const clipped = controls
          .filter((c) => {
            const box = c.getBoundingClientRect()
            return c.scrollWidth > c.clientWidth + 1 || box.left < -1 || box.right > innerWidth + 1
          })
          .map((c) => c.textContent)
        const toggle = document.querySelector('#detach').getBoundingClientRect()
        const heading = document.querySelector('#receipt-title').getBoundingClientRect()
        const art = document.querySelector('.art').getBoundingClientRect()
        return {
          width: innerWidth,
          axe: inspect,
          overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
          clipped,
          overlap: toggle.bottom > heading.top + 1,
          art: art.width > 60,
          active: r.height > 0 && document.querySelectorAll('h1').length === 1,
          violations: a.violations.map((v) => [v.id, v.nodes[0].failureSummary]),
        }
      }, inspect)
      audits.push(details)
      assert.deepEqual(details, {
        width: viewport.width,
        axe: inspect,
        overflow: 0,
        clipped: [],
        overlap: false,
        art: true,
        active: true,
        violations: [],
      })
    }
    try {
      const pages = await Promise.all(cases.map(open))
      const [ws, sse] = pages
      assert.equal(issued(), 5)
      await shot(ws.p, 'initial')
      await Promise.all(
        pages.map(async ({ p, stats }) => {
          const { mode, transport } = stats
          await p.locator('#vote').click()
          await has(p, 'latest', '2표')
          assert.equal(await p.locator('#receipt').textContent(), '–')
          assert.equal(await p.locator('#vote').isEnabled(), false)
          if (mode === 'replace') {
            await p.locator('#via').selectOption('sse')
            assert.equal(new URL(p.url()).searchParams.get('transport'), 'sse')
            await has(p, 'latest', '1표')
            await p.locator('#restart').click()
            await has(p, 'latest', '1표')
            return
          }
          if (mode === 'detach') {
            await p.locator('#detach').click()
            await has(p, 'observation', '화면 구독 0개')
            assert.equal(await p.locator('#latest').textContent(), '–')
            await p.getByText('분리 중 수신', { exact: true }).first().waitFor()
            if (transport === 'sse') {
              await shot(p, 'detached')
              await has(p, 'receipt', '2표')
              assert.equal(await p.locator('#latest').textContent(), '–')
            }
            await p.locator('#detach').click()
          }
          await has(p, 'latest', '3표')
          if (mode === 'attached') {
            assert.equal(await p.locator('#receipt').textContent(), '–')
            if (transport === 'ws') await shot(p, 'waiting')
          }
          await has(p, 'receipt', '2표')
          await has(p, 'observation', '다른 관객의 표까지 반영')
          assert.equal(await p.locator('#latest').textContent(), '3표')
          assert.equal(await p.locator('#vote').isEnabled(), false)
          stats.states = await p.evaluate(() => window.traceLab())
          const observed = stats.states.map((a) => a[0]).filter((x, i, v) => !i || x !== v[i - 1])
          assert.deepEqual(observed, mode === 'attached' ? ['1표', '2표', '3표'] : ['1표', '2표', '–', '3표'])
          assert.ok(
            stats.states.slice(1).every(([, answer, unlocked]) => !unlocked && ['–', '2표'].includes(answer)),
          )
          assert.deepEqual(
            [stats.ws, stats.sse, stats.submitted, stats.accepted],
            transport === 'ws' ? [1, 0, 1, 0] : [0, 1, 1, 1],
          )
          if (mode === 'attached') {
            const log = await p
              .locator('tbody tr')
              .evaluateAll((rows) => rows.map((row) => [...row.cells].map((c) => c.textContent)))
            assert.deepEqual(
              log.map((r) => r.slice(1)),
              [
                ['처음 연결', '관객 1명'],
                ['내 투표가 반영됨', '2표'],
                ['다른 관객이 투표함', '3표'],
                ['내 명령이 완료됨', '2표 시점 확인'],
              ],
            )
            stats.ms = Math.round((parseFloat(log[3][0]) - parseFloat(log[1][0])) * 1000)
            assert.ok(stats.ms >= 5800 && stats.ms < 9500)
          }
        }),
      )
      const replaced = pages[4]
      assert.equal(await replaced.p.locator('tbody tr').count(), 1)
      assert.equal(await replaced.p.locator('#receipt').textContent(), '–')
      assert.equal(await replaced.p.locator('#latest').textContent(), '1표')
      assert.deepEqual([replaced.stats.ws, replaced.stats.sse, replaced.stats.submitted], [1, 2, 1])
      assert.equal(issued(), 7)
      assert.equal(events.filter((x) => x.event === 'submitted').length, 5)
      const completed = events.filter((x) => x.event === 'released')
      assert.equal(completed.length, 4)
      for (const end of completed) {
        const steps = events.filter((x) => x.key === end.key)
        assert.deepEqual(
          steps.map((x) => [x.event, x.receipts]),
          [
            ['ready', 1],
            ['submitted', 2],
            ['overtook', 3],
            ['released', 3],
          ],
        )
        assert.deepEqual(end.votes, { daon: 'coast', seoyun: 'blue', seoyeon: 'sun' })
      }
      await shot(ws.p, 'desktop')
      await shot(sse.p, 'mobile')
      await layout(ws.p, desktop, true)
      await layout(sse.p, mobile, true)
      for (const width of [320, 360, 430, 600, 760, 761, 768, 844, 1024, 1090, 1091, 1280, 1440]) {
        await layout(ws.p, { width, height: width < 500 ? 750 : 900 })
        if (width === 320) await shot(ws.p, 'small')
      }
      assert.deepEqual(issues, [])
      const storage = completed.map((end) => ({
        counts: events.filter((x) => x.key === end.key).map((x) => x.receipts),
        votes: end.votes,
        revision: end.revision,
      }))
      results.push({
        name,
        version: browser.version(),
        runs: pages.map((x) => x.stats),
        storage,
        audits,
        issues,
      })
    } finally {
      await browser.close()
      await until(() => lab.count() === 0, 'all temporary stores released', 10000)
    }
    const closed = events.filter((x) => x.event === 'closed')
    assert.equal(new Set(closed.map((x) => x.key)).size, 7)
    assert.equal(closed.length, 7)
    results.at(-1).closed = closed.length
    console.error(name, 'WS + SSE, 2 attached, 2 detached, 1 replaced, 7 temporary stores closed')
  }
} finally {
  await lab.close()
}
console.log(JSON.stringify({ ok: true, results }))
