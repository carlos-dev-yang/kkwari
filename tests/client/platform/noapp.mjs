import { performance } from 'node:perf_hooks'
import { setTimeout as wait } from 'node:timers/promises'
import { launch } from '../../../scripts/browser.mjs'
import { finishNavigation } from './finish-navigation.mjs'

// Local control for macOS WebKit. No Go process, site, app or Worker.
// Preserve the first timeout. Changing the mode always starts a new run.
const [mode = 'plain', ...rest] = process.argv.slice(2)
if (rest.length || !['plain', 'pinned', 'paced', 'process'].includes(mode))
  throw Error('Choose plain, pinned, paced or process')
const noWindowAnimation = mode === 'process'
const browser = await launch('webkit', { noWindowAnimation })
const result = {
  name: 'webkit',
  version: browser.version(),
  test: 'data: text/html',
  context: 'ko-KR',
  mode,
  noWindowAnimation,
  attempted: 0,
  completed: 0,
  requests: 0,
  workers: 0,
  crashes: 0,
  timeout: 8000,
  records: [],
}
const ctx = await browser.newContext({ locale: 'ko-KR' })
ctx.on('request', () => result.requests++)
if (mode === 'pinned') await ctx.newPage()
let step = 'start',
  p,
  t = performance.now()
try {
  for (let i = 1; i <= 90; i++) {
    result.attempted = i
    const s = performance.now()
    step = 'newPage'
    p = await ctx.newPage()
    p.on('worker', () => result.workers++)
    p.on('crash', () => result.crashes++)
    const opened = performance.now()
    step = 'goto'
    await p.goto('data:text/html,<title>Empty</title>', { timeout: 8000, waitUntil: 'domcontentloaded' })
    const loaded = performance.now()
    step = 'close'
    await p.close()
    result.completed++
    if (mode === 'paced') await wait(180)
    if (i % 10 === 0 || (i >= 62 && i <= 65))
      result.records.push({
        i,
        newMs: +(opened - s).toFixed(1),
        gotoMs: +(loaded - opened).toFixed(1),
        totalMs: Math.round(performance.now() - t),
      })
  }
  result.ok = result.requests === 0 && result.workers === 0 && result.crashes === 0 && result.completed === 90
  if (!result.ok) process.exitCode = 1
} catch (e) {
  Object.assign(result, {
    ok: false,
    step,
    reason: e.message.split('\n')[0],
    blank: p?.url() === 'about:blank',
    pagesOpen: ctx.pages().length,
  })
  process.exitCode = 1
} finally {
  result.totalMs = Math.round(performance.now() - t)
  await finishNavigation(result, browser, ctx)
}
