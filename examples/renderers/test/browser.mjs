// This test runs against the built page. The UI and the Worker import no test code.
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { isDeepStrictEqual } from 'node:util'

// Read all layers in one browser turn. Give asynchronous renderers time to catch up.
// Each entry in expected comes from the scenario, including the engine observation.
export async function expectView(step, read, expected, timeout = 3000) {
  const until = performance.now() + timeout
  let actual
  do {
    actual = await read()
    if (isDeepStrictEqual(actual, expected)) return
    await wait(32)
  } while (performance.now() < until)
  const keys = new Set([...Object.keys(expected), ...Object.keys(actual)])
  const layer = [...keys].find(key => Object.hasOwn(expected, key) !== Object.hasOwn(actual, key)
    || !isDeepStrictEqual(actual[key], expected[key]))
  const diff = { step, layer, expected: expected[layer], actual: actual[layer], controller: actual.controller }
  throw Object.assign(Error(JSON.stringify(diff)), { diff })
}

async function probe() {
  // Import the page's own module once. The exported promise resolves to its existing owner.
  const script = document.querySelector('script[type=module][src]')
  if (!script) throw Error('Serve the built Shared counter page from dist/.')
  const { ready } = await import(script.src)
  const app = await ready
  if (!app) throw Error('Shared counter failed to open. ' + document.body.innerText)
  const originalClick = document.querySelector('#dom button').onclick
  const meter = () => app.controller.getSnapshot().meter
  window.counterTest = {
    current() {
      const frame = meter()
      return frame ? { rows: frame.rows, actions: frame.actions.map(a => a.action).sort(), busy: frame.busy } : null
    },
    async stale() {
      const before = meter()
      await originalClick()
      return [document.getElementById('notice').textContent, before === meter()]
    },
    async add() {
      const screen = app.flows.meter.attach()
      const add = screen.getSnapshot().actions.add
      const pending = add({ amount: 1 })
      screen.detach()
      const stale = await add({ amount: 1 }).then(() => 'accepted', error => error.code)
      return [(await pending).rows, stale, screen.getSnapshot() === undefined]
    },
    fill() {
      return app.flows.meter.getSnapshot().actions.add({ amount: 9997 })
    },
    close: () => app.close(),
  }
}

function observe() {
  const shown = element => element?.getClientRects().length > 0
  const enabled = element => shown(element) ? !element.disabled : null
  const result = { controller: window.counterTest.current() }
  for (const name of ['React', 'Vue', 'DOM']) {
    const root = document.getElementById(name.toLowerCase())
    const output = root.querySelector('output')
    result[name] = root.childElementCount === 0 ? null : {
      text: shown(output) ? output.innerText : null,
      add: enabled(root.querySelector('button')),
    }
  }
  result.clear = enabled(document.getElementById('clear'))
  return result
}

export async function checkCounter({ run, click }) {
  await run(probe)
  const counted = ['meter.add', 'meter.clear']
  function check(step, count, text, actions = counted) {
    const rows = count === null ? [] : [{ meterCount: count }]
    const controller = actions ? { rows, actions, busy: false } : null
    const view = text === null ? null : { text, add: Boolean(actions?.includes('meter.add')) }
    const clear = view ? Boolean(actions?.includes('meter.clear')) : null
    return expectView(step, () => run(observe), { controller, React: view, Vue: view, DOM: view, clear })
  }

  await check('open', null, '—', ['meter.add'])
  await click('#react button')
  await check('React add', 1, '1')
  assert.deepEqual(await run(() => window.counterTest.stale()), ['Could not apply the command. STALE_VIEW', true])
  await check('old DOM click', 1, '1')
  await click('#vue button')
  await check('Vue add', 2, '2')
  await click('#dom button')
  await check('DOM add', 3, '3')
  await run(() => {
    const add = document.querySelector('#dom button').onclick
    const clear = document.getElementById('clear').onclick
    window.counterTest.removedClicks = async () => [await add(), await clear()]
  })
  await click('#toggle')
  assert.deepEqual(await run(() => window.counterTest.removedClicks()), ['STALE_VIEW', 'STALE_VIEW'])
  assert.equal(await run(() => document.getElementById('notice').textContent), 'The same counter is still running.')
  await check('detach', 3, null)
  assert.deepEqual(await run(() => window.counterTest.add()), [[{ meterCount: 4 }], 'STALE_VIEW', true])
  await check('no views', 4, null)
  await run(() => {
    const first = {}
    const observer = new MutationObserver(() => {
      for (const output of document.querySelectorAll('#views output'))
        first[output.parentElement.id] ??= output.textContent
    })
    observer.observe(document.getElementById('views'), { subtree: true, childList: true })
    window.counterTest.first = () => { observer.disconnect(); return first }
  })
  await click('#toggle')
  await check('reattach', 4, '4')
  assert.deepEqual(await run(() => window.counterTest.first()), { react: '4', vue: '4', dom: '4' })
  // Remove the standalone button without advancing the count. Its original
  // action must expire solely because this screen was detached.
  await click('#toggle')
  await run(() => { window.counterTest.detachedClick = document.getElementById('once').onclick })
  await click('#toggle')
  assert.equal(await run(() => window.counterTest.detachedClick()), 'STALE_VIEW')
  assert.equal(await run(() => document.getElementById('notice').textContent), 'Each button updates all three views.')
  await check('old detached click', 4, '4')
  await click('#toggle')
  await click('#once')
  await check('detached button', 5, null)
  assert.equal(await run(() => document.getElementById('notice').textContent), 'Added. Reattach to see the current count.')
  await click('#toggle')
  await check('reattach again', 5, '5')
  await click('#clear')
  await check('clear', 0, '0')
  // Detach in the same browser turn, before the Worker can reply. The
  // standalone button must pick up the new offer even with no subscribers.
  await run(async () => {
    const submitted = document.querySelector('#dom button').onclick()
    document.getElementById('toggle').click()
    await submitted
  })
  await check('detach while adding', 1, null)
  assert.equal(await run(() => document.getElementById('once').disabled), false)
  await click('#once')
  await check('detached after settlement', 2, null)
  await click('#toggle')
  await check('reattach after settlement', 2, '2')
  await run(() => window.counterTest.fill())
  await check('one left', 9999, '9999')
  await click('#dom button')
  await check('capacity', 10000, '10000', ['meter.clear'])
  await click('#toggle')
  assert.equal(await run(() => document.getElementById('once').disabled), true)
  await click('#toggle')
  await check('capacity after reattachment', 10000, '10000', ['meter.clear'])
  await click('#clear')
  await check('clear restores Add', 0, '0')
  await run(() => window.counterTest.close())
  await check('close', null, '—', null)
}

if (process.argv[1] === import.meta.filename) {
  const url = process.argv[2] ?? 'http://127.0.0.1:4173/'
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/, 'Pass the local Shared counter URL')
  const { chromium } = await import('playwright')
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const response = await page.goto(url)
    assert.equal(response.status(), 200, 'Serve the built Shared counter page from dist/.')
    await checkCounter({ run: fn => page.evaluate(fn), click: selector => page.locator(selector).click() })
    assert.deepEqual(errors, [])
    console.log('PASS  React, Vue and DOM agree with the controller and the scenario. Stale action rejected.')
  } catch (error) {
    if (!error.diff) throw error
    console.error(JSON.stringify({ ok: false, ...error.diff }))
    process.exitCode = 1
  } finally {
    await browser.close()
  }
}
