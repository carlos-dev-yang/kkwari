import { firefox } from './firefox-bidi.mjs'
import { launch } from '../../../scripts/browser.mjs'
import { setTimeout as pause } from 'node:timers/promises'
export async function start(name) {
  if (name === 'installed-firefox') return firefox()
  if (name === 'system-wk') return (await import('./embedded.mjs')).embedded()
  const tick = performance.now()
  const browser = await launch(name)
  try {
    const started = Math.round(performance.now() - tick)
    const events = []
    const context = await browser.newContext({ locale: 'ko-KR', viewport: { width: 1440, height: 1000 } })
    context.setDefaultTimeout(8500)
    const session = {
      name,
      version: browser.version(),
      events,
      started,
      finish: async () => {
        await context.close()
        await browser.close()
      },
    }
    async function newPage() {
      const p = await context.newPage()
      let count = 0
      p.on('worker', () => count++)
      p.on('pageerror', (error) =>
        events.push({ method: 'log.entryAdded', params: { level: 'error', text: error.message } }),
      )
      p.on('console', (m) => {
        if (['warning', 'error'].includes(m.type()))
          events.push({ method: 'log.entryAdded', params: { level: m.type(), text: m.text() } })
      })
      return {
        workers: () => count,
        goto: (url) => p.goto(url, { waitUntil: 'domcontentloaded' }),
        size: (width, height) => p.setViewportSize({ width, height }),
        run: (fn, ...args) => p.evaluate('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')'),
        async wait(fn, description, ms = 6200) {
          const until = performance.now() + ms
          do {
            const value = await this.run(fn)
            if (value) return value
            await pause(32)
          } while (performance.now() < until)
          throw Error('Missing ' + description + ' on ' + p.url())
        },
        async click(find) {
          const handle = await p.evaluateHandle(find)
          try {
            await handle.asElement().click({ timeout: 4000 })
          } finally {
            await handle.dispose()
          }
        },
      }
    }
    return { ...session, newPage, page: await newPage() }
  } catch (e) {
    await browser.close()
    throw e
  }
}
export async function activate(b, p) {
  if (b.send) await b.send('browsingContext.activate', { context: p.context })
}
export function logs(b) {
  return b.events
    .filter((e) => e.method === 'log.entryAdded' && ['error', 'warning', 'warn'].includes(e.params.level))
    .map((e) => [e.params.level, e.params.text?.slice(0, 165)])
}
export const visible = () => ({
  url: location.pathname,
  title: document.title,
  lang: document.documentElement.lang,
  runtime: document.body.dataset.runtime,
  empty: document.body.innerText.trim().length < 25,
  overlay: !!document.querySelector(
    'vite-error-overlay,nextjs-portal,iframe#webpack-dev-server-client-overlay',
  ),
  width: innerWidth,
  height: innerHeight,
  overflow: document.documentElement.scrollWidth - innerWidth,
  modules: performance
    .getEntriesByType('mark')
    .filter((m) => m.name.startsWith('kkwari.instance.'))
    .map((m) => m.detail.id)
    .sort(),
  compiles: performance
    .getEntriesByType('mark')
    .filter((m) => m.name.startsWith('kkwari.compile.'))
    .map((m) => m.detail.id)
    .sort(),
})
export const identity = () => [
  performance.timeOrigin,
  document.body.dataset.engine,
  document.body.dataset.modules,
  performance.getEntriesByType('mark').filter((m) => m.name.startsWith('kkwari.instance.')).length,
]
export const counters = () =>
  Object.fromEntries(
    Array.from(document.querySelectorAll('#kkwari-monitor dd'), (el) => [
      el.dataset.counter,
      Number(el.textContent),
    ]),
  )
export const select = (p, selector, value) =>
  p.run(
    (query, v) => {
      const s = document.querySelector(query)
      if (!s || s.disabled) throw Error('select unavailable')
      s.value = v
      s.dispatchEvent(new Event('change', { bubbles: true }))
    },
    selector,
    value,
  )
export const css = (query) => new Function('return document.querySelector(' + JSON.stringify(query) + ')')
export const exists = (query) =>
  new Function('return !!document.querySelector(' + JSON.stringify(query) + ')')
export const api = (rows) => rows.filter((e) => e.path.startsWith('/v1/')).map((e) => [e.kind, e.path])
export function latency(from) {
  return Math.round(performance.now() - from)
}
