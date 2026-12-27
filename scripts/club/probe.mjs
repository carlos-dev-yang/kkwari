// The browser only sees the installed public entry. No reference to app
// internals or its UI. No watcher is installed unless a test attaches one.
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { controlledLink } from './link.mjs'

export async function until(condition, name, ms = 9000) {
  const start = performance.now()
  do {
    const value = await condition()
    if (value) return value
    await wait(25)
  } while (performance.now() - start < ms)
  throw Error('Timed out waiting for ' + name)
}

// Keep the tick from advancing the revision between reading the pause
// offer and submitting it. No retries: a stale or rejected pause still fails.
export async function pauseChart(probe) {
  const tick = probe.link.hold('pulse.tick')
  try {
    assert.equal(await tick.reached(), 200)
    assert.equal((await probe.ok('pulse.pause')).paused, true)
  } finally {
    tick.pass()
  }
}

export async function openProbe(browser, { url, codes }, actor) {
  const context = await browser.newContext()
  const link = await controlledLink(url)
  const errors = []
  async function close() {
    await context.close()
    await link.close()
  }
  try {
    const page = await context.newPage()
    page.on('pageerror', (e) => errors.push([e.message, e.stack].join(' ')))
    page.setDefaultTimeout(8000)
    await page.goto(link.url + '/probe')
    const session = await page.evaluate(
      async ({ name, password }) => {
        const response = await fetch('/api/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name, password }),
        })
        if (!response.ok) throw Error('Login status ' + response.status)
        const { startKkwari } = await import('/kkwari/index.mjs')
        window.owner = await startKkwari()
        const c = owner.controller
        window.task = (id) => c.getSnapshot()[id]
        window.offer = (id, action) => task(id)?.actions.find((a) => a.action === action)
        window.perform = async (id, action, input) => {
          const command = offer(id, action)
          if (!command)
            throw Error(action + ' unavailable, ' + JSON.stringify(task(id)?.actions.map((a) => a.action)))
          const receipt = await c.send(command, input)
          return { code: receipt.code, row: receipt.rows[0], current: c.isCurrent(receipt) }
        }
        return Object.fromEntries(Object.entries(c.getSnapshot()).map(([id, v]) => [id, v.rows[0]?.sequence]))
      },
      { name: actor, password: codes[actor] },
    )
    assert.deepEqual(Object.keys(session).sort(), ['gallery', 'market', 'pulse', 'social'])
    for (const [name, seq] of Object.entries(session))
      assert(Number.isInteger(seq) && seq > 0, 'no initial sequence for ' + name)
    const view = (id) => page.evaluate((id) => window.task(id)?.rows[0], id)
    const poll = await view('gallery')
    assert.equal(Object.hasOwn(poll, 'choice'), actor !== 'curator')
    for (const work of poll.works) {
      assert.equal(Object.hasOwn(work, 'canCast'), actor !== 'curator')
    }
    const offered = (action) =>
      page.evaluate(([id, key]) => !!window.offer(id, key), [action.split('.')[0], action])
    const submit = async (action, input = {}) => {
      const id = action.split('.')[0]
      await until(() => offered(action), 'offer for ' + action)
      return page.evaluate(([id, key, input]) => window.perform(id, key, input), [id, action, input])
    }
    const ok = async (...args) => {
      const result = await submit(...args)
      assert.equal(result.code, undefined, args[0] + ': ' + result.code)
      return result.row
    }
    return { page, context, link, errors, close, session, view, offered, submit, ok }
  } catch (error) {
    error.message += '; observed ' + link.log.map((s) => s.action).join(' → ')
    await close()
    throw error
  }
}
