import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { root } from '../node/paths.mjs'

// No fake subscription store. Mount both shipped renderer bundles against a
// single, separate HTTP session. Keep the real SSR document open alongside.
export async function checkBindings(page, url, service) {
  const release = readFileSync(root + 'dist/release', 'utf8').trim()
  await page.goto(url)
  await page.locator('html[data-ready=true]').waitFor()
  const callsBefore = service.calls.length
  const observed = await page.evaluate(async (release) => {
    const base = '/assets/' + release + '/runtime/'
    const [{ remoteSession }, { externalStore }, react, vue] = await Promise.all([
      import(base + 'remote.mjs'),
      import(base + 'store.mjs'),
      import('/studio-ui/react.mjs'),
      import('/studio-ui/vue.mjs'),
    ])
    const boot = await (await fetch('/studio', { headers: { accept: 'application/json' } })).json()
    const session = await remoteSession(boot)
    let active = 0,
      total = 0,
      stops = 0
    const notifications = []
    const attempts = []
    const baseStore = externalStore(session)
    const store = Object.freeze({
      ...baseStore,
      subscribe(fn) {
        active++
        total++
        const detach = baseStore.subscribe(() => {
          notifications.push(baseStore.getSnapshot().phase)
          fn()
        })
        return () => {
          stops++
          active--
          detach()
        }
      },
    })
    const [left, right] = ['left', 'right'].map((name) => {
      const root = document.createElement('div')
      root.dataset.test = name
      document.body.append(root)
      return root
    })
    const wait = async (predicate) => {
      const start = performance.now()
      while (!predicate()) {
        if (attempts.some((x) => x.error))
          throw Error(
            'Rejected displayed form: ' +
              JSON.stringify({ attempts, notifications, prices: prices(), phase: store.getSnapshot().phase }),
          )
        if (performance.now() - start > 4000)
          throw Error(
            'Subscription condition failed: ' +
              predicate +
              ' ' +
              JSON.stringify({
                active,
                total,
                stops,
                attempts,
                notifications,
                prices: prices(),
                phase: store.getSnapshot().phase,
              }),
          )
        await new Promise(requestAnimationFrame)
      }
    }
    const first = store.getSnapshot()
    const stable =
      Object.isFrozen(first) &&
      Object.isFrozen(first.estimate) &&
      Object.is(first, store.getSnapshot()) &&
      Object.is(first, store.getServerSnapshot())
    const controls = {
      submit(form, view) {
        const values = [...new FormData(form)]
        const attempt = { copies: form.elements.copies.value, from: view.stamp.revision }
        attempts.push(attempt)
        return store.dispatchForm('press.estimate', values, view).then(
          (v) => {
            attempt.to = v.stamp.revision
          },
          (e) => {
            attempt.error = e.code
          },
        )
      },
    }
    const fields = boot.commands.find((c) => c.action === 'press.estimate').inputSchema.properties
    const props = { store, controls, fields }
    const prices = () => [left, right].map((el) => el.querySelector('.total')?.textContent)
    const cycles = []
    for (let i = 0; i < 5; i++) {
      const a = react.mount(left, props, false),
        b = vue.mount(right, props, false)
      await wait(() => active === 2 && prices().every((price) => price === '19,060원'))
      a()
      b()
      await wait(() => active === 0)
      cycles.push([active, left.childElementCount, right.childElementCount])
    }
    const a = react.mount(left, props, false),
      b = vue.mount(right, props, false)
    await wait(() => active === 2 && prices().every((price) => price === '19,060원'))
    left.querySelector('[name=copies]').value = '201'
    left.querySelector('form').requestSubmit()
    await wait(() => prices().every((price) => price === '28,060원'))
    const sameView = store.getSnapshot() === session.read() && store.getServerSnapshot() === first
    const firstNotifications = notifications.slice()
    let rejected
    try {
      await store.dispatch('press.save', {}, first)
    } catch (e) {
      rejected = e.code
    }
    a()
    await wait(() => active === 1)
    right.querySelector('[name=copies]').value = '101'
    right.querySelector('form').requestSubmit()
    await wait(() => prices()[1] === '19,060원')
    const lastNotifications = notifications.slice(firstNotifications.length)
    b()
    await wait(() => active === 0)
    await session.close()
    return {
      attempts,
      stable,
      sameView,
      active,
      total,
      stops,
      cycles,
      firstNotifications,
      lastNotifications,
      rejected,
    }
  }, release)
  assert.deepEqual(
    observed.attempts.map((x) => [x.copies, x.error ?? null]),
    [
      ['201', null],
      ['101', null],
    ],
  )
  assert.equal(observed.attempts[0].to, observed.attempts[1].from)
  assert.ok(observed.attempts[1].to > observed.attempts[1].from)
  assert.equal(observed.stable, true)
  assert.equal(observed.sameView, true)
  assert.equal(observed.active, 0)
  assert.equal(observed.total, 12)
  assert.equal(observed.stops, 12)
  assert.deepEqual(
    observed.cycles,
    Array.from({ length: 5 }, () => [0, 0, 0]),
  )
  assert.deepEqual(observed.firstNotifications, ['pressLoading', 'pressLoading', 'pressReady', 'pressReady'])
  assert.deepEqual(observed.lastNotifications, ['pressLoading', 'pressReady'])
  assert.equal(observed.rejected, 'STALE_VIEW')
  assert.deepEqual(
    service.calls.slice(callsBefore).map((c) => c.action),
    Array(3).fill('press.estimate'),
  )
  return observed
}
