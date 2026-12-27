// Exercise the real 25-second watermark deadline. One loopback server,
// multiple browser engines, one silent Go connection. No accelerated clock.
import assert from 'node:assert/strict'
import { launch } from '../../scripts/browser.mjs'
import { interruptible } from './interruptible.mjs'
import { until } from './helper.mjs'

const cleanup = [],
  screens = [],
  issues = []
const tick = () => Math.round(performance.now())
const total = (p, n) => p.locator('aside [data-total="' + n + '"]').waitFor({ timeout: 8000 })
async function open(browser, name, transport, url) {
  const p = await browser.newPage({ viewport: { width: 1450, height: 960 }, locale: 'ko-KR' })
  p.on('pageerror', (e) => issues.push([name, e.message]))
  p.on('console', (m) => {
    if (['error', 'warning'].includes(m.type())) issues.push([name, m.text().slice(0, 160)])
  })
  p.on('response', (r) => {
    if (r.status() >= 400) issues.push([name, r.status()])
  })
  const target = url + '/shop?transport=' + transport
  await p.goto(target, { waitUntil: 'domcontentloaded' })
  await total(p, 0)
  const read = await p.evaluateHandle(() => {
    const timeline = []
    function inspect() {
      const v = document.querySelector('main')
      const frame = {
        sequence: v.dataset.sequence || '',
        value: v.querySelector('aside [data-total]')?.dataset.total ?? null,
        controls: v.querySelectorAll('aside button:enabled').length,
        notice: v.querySelector('[role=alert] span')?.textContent ?? '',
      }
      if (JSON.stringify(timeline.at(-1)) !== JSON.stringify(frame)) timeline.push(frame)
    }
    inspect()
    const observer = new MutationObserver(inspect)
    observer.observe(document.querySelector('#app'), {
      childList: true,
      attributes: true,
      subtree: true,
      characterData: true,
    })
    return () => {
      observer.disconnect()
      return timeline
    }
  })
  return { p, name, version: browser.version(), transport, read, target }
}
try {
  const engines = []
  for (const name of (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')) {
    const browser = await launch(name)
    engines.push({ name, browser })
    cleanup.push(() => browser.close())
  }
  const data = await interruptible({ after: (fn) => cleanup.push(fn) })
  const url = data.urls.seoyun
  screens.push(
    ...(await Promise.all(
      engines.flatMap(({ name, browser }) =>
        ['ws', 'sse'].map((transport) => open(browser, name, transport, url)),
      ),
    )),
  )
  assert.equal(data.connections(), 1)
  data.holdOnce()
  console.error(
    'Blackout · ' + screens.length + ' browser controllers · waiting on the unmodified Go heartbeat',
  )
  const before = tick()
  const writer = screens[0].p
  await writer.getByRole('button', { name: '블루 가든 담기', exact: true }).click()
  await total(writer, 31000)
  await until(() => data.held() >= 1, 'held Go update')
  assert.equal(data.db().Carts.seoyun.Items.blue, 1)
  for (const { p } of screens.slice(1)) await total(p, 0)
  await until(() => data.cut() !== undefined, 'real watermark deadline', 34000)
  const elapsed = data.cut()
  assert.ok(elapsed >= 24900 && elapsed < 34000, 'watchdog elapsed ' + elapsed)
  await Promise.all(screens.map(({ p }) => total(p, 31000)))
  const recovered = tick() - before
  assert.equal(data.writes(), 1)
  assert.equal(data.connections(), 2)
  assert.ok(data.held() >= 3)
  console.error('Blackout · restored all controllers · Go PUT count', data.writes())
  data.deny()
  data.hub.disconnect()
  const results = []
  for (const { name, p, transport, version, target, read } of screens) {
    await p.getByText('접근 권한이 바뀌었습니다. 다시 열어 주세요.', { exact: true }).waitFor()
    assert.equal(p.url(), target)
    const rows = await read.evaluate((run) => run())
    const cut = rows.findIndex((r) => r.notice === '연결을 다시 열고 있습니다.')
    assert.ok(cut > 0 && cut < rows.length - 2, name + ' ' + transport + ' ' + JSON.stringify(rows))
    assert.equal(rows[cut].value, null)
    assert.equal(rows[cut].controls, 0)
    assert.equal(rows[cut].sequence, '')
    const after = rows.slice(cut + 1).filter((r) => r.value !== null)
    assert.ok(after.length > 0)
    assert.ok(after.every((r) => r.value === '31000' && Number(r.sequence) >= 2))
    assert.equal(rows.at(-1).controls, 0)
    assert.equal(rows.at(-1).value, null)
    assert.equal(rows.filter((r) => r.value === null && !r.notice).length, 0)
    results.push({ name, version, transport, rows })
    await read.dispose()
  }
  assert.deepEqual(issues, [])
  console.log(
    JSON.stringify({
      ok: true,
      deadline: 25000,
      elapsedMs: Math.round(elapsed),
      afterWriteMs: recovered,
      heldChunks: data.held(),
      writes: data.writes(),
      results,
      issues,
    }),
  )
} finally {
  for (const fn of cleanup.reverse()) await fn()
}
