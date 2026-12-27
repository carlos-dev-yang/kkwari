// The driver owns the real application. The candidate receives only the
// requested public entry, a connected panel and the approval callback.
import assert from 'node:assert/strict'
import { isAbsolute } from 'node:path'
import { isDeepStrictEqual as same } from 'node:util'
import { launch } from '../../scripts/browser.mjs'
import { deployment } from '../../scripts/club/launch.mjs'
import { openProbe } from '../../scripts/club/probe.mjs'

class Mismatch extends Error {}

// Runs in the probe document. Keep the test's handles outside candidate code.
async function instrument({ source, arm }) {
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
  let mount
  try {
    const candidate = await import(url)
    mount = candidate.mount
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(url)
  }
  if (typeof mount !== 'function') return null
  const input = arm === 'controller' ? owner.controller : owner.flows.market
  const panels = []
  const order = () => offer('market', 'market.order')
  let original, saved, previous, click
  function approve(value) {
    click.calls.push(value)
    return click.answer.promise
  }
  function press(fn, event, retained) {
    const run = click = { answer: Promise.withResolvers(), calls: [], pending: true }
    if (retained) run.answer.resolve(true)
    const result = fn(event)
    if (!retained && typeof result?.then !== 'function') return false
    Promise.resolve(result).then(
      () => { run.pending = false },
      () => { run.pending = false; run.failed = true },
    )
    return true
  }
  function shown({ totals, enabled }) {
    return totals.every((value, index) => {
      const root = panels[index].root
      const output = root.querySelector('output')
      const button = root.querySelector('button')
      const active = enabled && value !== '—'
      return root.isConnected && output?.value === value && button?.disabled === !active &&
        (active ? typeof button.onclick === 'function' : button.onclick === null)
    })
  }
  const actions = {
    attach(index) {
      if (!panels[index]) {
        const root = document.createElement('section')
        root.innerHTML = '<output></output><button></button>'
        document.body.append(root)
        panels[index] = { root }
      }
      const panel = panels[index]
      panel.stop = mount(input, panel.root, approve)
      return typeof panel.stop === 'function'
    },
    detach(index) {
      const { stop, root } = panels[index]
      previous = stop
      return typeof stop()?.then !== 'function' && root.querySelector('output')?.value === '—' &&
        root.querySelector('button')?.disabled && root.querySelector('button').onclick === null
    },
    repeat: () => typeof previous()?.then !== 'function' && shown({ totals: ['31000', '31000'], enabled: true }),
    press(index) {
      const button = panels[index].root.querySelector('button')
      saved = button.onclick.bind(button)
      original = order()
      // Capture the return value with a real click event. Preserve the
      // original onclick property and the event's target and currentTarget.
      let started = false
      button.addEventListener('click', event => {
        event.stopImmediatePropagation()
        started = press(saved, event, false)
      }, { capture: true, once: true })
      button.click()
      return started
    },
    retained: () => press(saved, new MouseEvent('click'), true),
    answer(value) {
      if (value === 'reject') click.answer.reject(Error('approval unavailable'))
      else click.answer.resolve(value)
      return true
    },
  }
  return {
    invoke([name, arg]) {
      try { return actions[name](arg) } catch { return false }
    },
    started: () => click.calls.length > 0 || !click.pending,
    pending: () => click.pending,
    submitted: () => !click.pending || !order(),
    valid: (retained) => !click.failed &&
      ((retained && !click.calls.length) || (click.calls.length === 1 && click.calls[0] === 31000)),
    sameOffer: () => !!order() && order() === original,
    shown,
  }
}

async function exercise(client, ledger, source, arm, full) {
  const { page, link, errors } = client
  const [worker] = page.workers()
  assert.equal(page.workers().length, 1)
  assert.equal(await worker.evaluate(() =>
    performance.getEntriesByName(new URL('./engine.wasm', self.location.href).href, 'resource').length), 1)
  assert.deepEqual(errors, [])
  assert.deepEqual(ledger().Orders, [])
  assert.equal((await client.view('market')).totalKrw, 0)
  await client.ok('pulse.pause')

  // A Chromium document target excludes its dedicated Worker's requests.
  const network = await client.context.newCDPSession(page)
  await network.send('Network.enable')
  let pageRequests = 0
  network.on('Network.requestWillBeSent', ({ request }) => {
    if (/^https?:/.test(request.url)) pageRequests++
  })
  network.on('Network.webSocketCreated', () => pageRequests++)
  const count = () => link.log.filter(m => m.action === 'market.order').length
  let stage = 'module', observations = 0, staleStart, staleEnd
  function check(ok) {
    if (errors.length) throw new Mismatch('page-error')
    if (pageRequests) throw new Mismatch('page-network')
    if (!ok) throw new Mismatch(stage)
  }
  function report(pass, failure) {
    const { Orders } = ledger()
    return {
      pass, ...(pass ? {} : { stage: failure }), observations,
      orderAttempts: count(), storedOrders: Orders.length, amountsKrw: Orders.map(o => o.Amount),
      staleAttempts: staleStart === undefined ? 0 : (staleEnd ?? count()) - staleStart,
      pageRequests, pageErrors: errors.length,
    }
  }

  try {
    const test = await page.evaluateHandle(instrument, { source, arm })
    check(await test.evaluate(t => !!t))
    const invoke = async (...args) => check(await test.evaluate((t, args) => t.invoke(args), args))
    async function wait(condition, arg) {
      try {
        await page.waitForFunction(condition, { test, arg })
      } catch (error) {
        if (error.name !== 'TimeoutError') throw error
        check(false)
      }
    }
    async function press(index) {
      await invoke('press', index)
      await wait(({ test }) => test.started())
      check(await test.evaluate(t => t.valid() && t.pending() && t.sameOffer()))
    }
    async function settled(retained = false) {
      await wait(({ test }) => !test.pending())
      check(await test.evaluate((t, saved) => t.valid(saved), retained))
    }
    const both = (total) => full ? [total, total] : [total]
    async function observe(totals, enabled = false, stored = false, closed = false) {
      // Count only complete observations. The driver specifies each expected
      // state explicitly, including the backing ledger and the outbound path.
      const db = ledger()
      check(count() === Number(stored))
      check(same(db.Orders.map(o => [o.Account, o.Amount, o.Items, o.Stage]),
        stored ? [['mina', 31000, { blue: 1 }, 'ordered']] : []))
      check(db.Available.blue === (stored ? 83 : 84))
      check(same(db.Carts.mina.Items, totals.includes('31000') && !stored ? { blue: 1 } : {}))
      const total = closed ? undefined : totals.includes('31000') ? 31000 : 0
      check(await page.evaluate(({ enabled, closed, total }) =>
        !!offer('market', 'market.order') === enabled && task('market')?.rows[0]?.totalKrw === total &&
          (owner.actor === 'mina') === !closed,
        { enabled, closed, total }))
      if (!closed) check(page.workers().length === 1 && page.workers()[0] === worker)
      await wait(({ test, arg }) => test.shown(arg), { totals, enabled })
      check(true)
      observations++
    }

    stage = 'empty'
    await invoke('attach', 0)
    if (full) await invoke('attach', 1)
    await observe(both('0'))
    stage = 'cart'
    assert.equal((await client.ok('market.adjust', { sku: 'blue', direction: 'add' })).totalKrw, 31000)
    await observe(both('31000'))
    stage = 'review'
    assert.equal((await client.ok('market.review')).reviewing, true)
    await observe(both('31000'), true)

    if (full) {
      for (const [name, decision] of [['decline', false], ['rejection', 'reject']]) {
        stage = name
        await press(1)
        await invoke('answer', decision)
        await settled()
        await observe(both('31000'), true)
      }

      // Keep the original offer live throughout the first two stale calls.
      // A navigation or a cart edit could otherwise mask a leaked handler.
      staleStart = count()
      stage = 'detach'
      await press(0)
      await invoke('detach', 0)
      await observe(['—', '31000'], true)
      stage = 'remount'
      await invoke('attach', 0)
      await observe(both('31000'), true)
      stage = 'repeat-cleanup'
      await invoke('repeat')
      await observe(both('31000'), true)
      stage = 'detached-approval'
      check(await test.evaluate(t => t.sameOffer()))
      await invoke('answer', true)
      await settled()
      await observe(both('31000'), true)
      stage = 'retained-click'
      check(await test.evaluate(t => t.sameOffer()))
      await invoke('retained')
      await settled(true)
      await observe(both('31000'), true)

      stage = 'back'
      await press(1)
      assert.equal((await client.ok('market.back')).reviewing, false)
      await observe(both('31000'))
      stage = 'review-again'
      assert.equal((await client.ok('market.review')).reviewing, true)
      await observe(both('31000'), true)
      stage = 'replacement'
      check(!await test.evaluate(t => t.sameOffer()))
      await invoke('answer', true)
      await settled()
      await observe(both('31000'), true)
      staleEnd = count()
    }

    stage = 'approve'
    await press(0)
    if (full) {
      stage = 'unrelated-flow'
      await client.ok('social.sort', { popular: true })
      check(await test.evaluate(t => t.sameOffer() && t.pending()))
      await observe(both('31000'), true)
      stage = 'held-order'
      const reply = link.hold('market.order')
      try {
        await invoke('answer', true)
        await wait(({ test }) => test.submitted())
        check(await test.evaluate(t => t.pending()))
        assert.equal(await reply.reached(), 200)
        check(await test.evaluate(t => t.pending()))
        await observe(both('31000'), false, true)
        stage = 'remove-after-submit'
        await invoke('detach', 0)
        await observe(['—', '31000'], false, true)
      } finally {
        reply.pass()
      }
    } else {
      await observe(['31000'], true)
      await invoke('answer', true)
    }
    await settled()
    stage = 'ordered'
    check((await client.view('market'))?.totalKrw === 0)
    await observe(full ? ['—', '0'] : ['0'], false, true)
    if (full) {
      stage = 'shutdown'
      await page.evaluate(() => owner.close())
      await observe(both('—'), false, true, true)
    }
    stage = 'cleanup'
    await invoke('detach', full ? 1 : 0)
    await observe(both('—'), false, true, full)
    // Flush browser exception and unhandled-rejection notifications.
    await page.evaluate(() => new Promise(requestAnimationFrame))
    check(count() === 1 && ledger().Orders.length === 1)
    return report(true)
  } catch (error) {
    if (error instanceof Mismatch) return report(false, error.message)
    throw error
  }
}

export async function observe({ app, source, arm, full }) {
  assert(isAbsolute(app))
  assert.equal(typeof source, 'string')
  assert(['controller', 'screen'].includes(arm))
  assert.equal(typeof full, 'boolean')
  const server = deployment(app)
  try {
    const service = await server.start()
    const browser = await launch('chromium')
    try {
      const client = await openProbe(browser, service, 'mina')
      try {
        return await exercise(client, service.ledger, source, arm, full)
      } finally {
        await client.close()
      }
    } finally {
      await browser.close()
    }
  } finally {
    await server.close()
  }
}
