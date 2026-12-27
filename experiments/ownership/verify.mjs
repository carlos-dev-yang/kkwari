// Optional schedule exploration. Run with node experiments/ownership/verify.mjs.
// A controlled in-memory transport counts calls separately from real Go writes.
import assert from 'node:assert/strict'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { openRealtime } from '../../adapters/realtime.mjs'
import { readers } from '../../client/readers.mts'
import { openApp } from '../../runtime/app.mjs'
import { compose } from '../../runtime/controller.mjs'

const slots = ['shop', 'feed', 'live']
const causes = ['FORBIDDEN', 'EXPIRED']
const paths = ['end', 'disconnect']
const orders = slots.flatMap(a => slots.flatMap(b =>
  a === b ? [] : [[a, b, slots.find(c => c !== a && c !== b)]],
))

function packet(id, code) {
  const view = {
    protocol: 'relay.view/1', lang: 'ko', revision: id, columns: [], busy: false,
    rows: [{ totalKrw: 52000 }],
    actions: id === 'shop' ? [{ action: 'market.adjust', access: 'write' }] : [],
  }
  return JSON.stringify({
    protocol: 'relay.stream/2', id,
    ...(code ? { seq: 2, kind: 'end', code } : { seq: 1, kind: 'view', view }),
  })
}

async function run({ registration, activation, origin, path, code, early }) {
  const links = {}, tasks = {}, observed = [], sends = [], attempts = []
  let app, offer, retained, borrowed
  // Subscribers may deliberately swallow callback errors. Record the
  // observations now and assert them outside the controller afterwards.
  function inspect(stage) {
    if (!offer) return
    const main = app.controller, child = tasks.shop, other = borrowed.controller
    observed.push({
      stage,
      empty: !Object.keys(main.getSnapshot()).length && !Object.keys(main.getServerSnapshot()).length &&
        !child.getSnapshot().rows.length && !child.getServerSnapshot().actions.length &&
        !other.getSnapshot().shop.rows.length && !other.getServerSnapshot().shop.rows.length &&
        retained.totalKrw.getSnapshot() === undefined && readers(main).shop.totalKrw.getSnapshot() === undefined,
    })
    function attempt(route, controller, expected) {
      const result = controller.send(offer, { sku: 'blue', direction: 'add' })
      attempts.push(result.then(() => ({ stage, route, expected, actual: 'sent' }),
        error => ({ stage, route, expected, actual: error.code })))
    }
    attempt('app', main, code)
    attempt('child', child, origin === 'shop' ? code : 'CLOSED')
    attempt('borrowed', other, 'STALE_VIEW')
  }

  function opener(key) {
    return async signal => {
      const subscribe = () => signal.addEventListener('abort', () => inspect('app'), { once: true })
      if (early) subscribe()
      const owner = await openRealtime({
        signal, retries: 0,
        connect(link) {
          links[key] = link
          link.signal.addEventListener('abort', () => inspect('link'), { once: true })
          return raw => sends.push(raw)
        },
      })
      if (!early) subscribe()
      tasks[key] = owner.controller
      owner.controller.watch(view => { if (!view.revision) inspect('child') })
      return {
        ...owner,
        close() {
          inspect('close')
          return owner.close()
        },
      }
    }
  }
  const opening = openApp(Object.fromEntries(registration.map(key => [key, opener(key)])))
  await nextTurn()
  for (const key of activation) {
    links[key].packet(packet(key))
    await nextTurn()
  }
  app = await opening
  borrowed = compose({ shop: tasks.shop })
  retained = readers(app.controller).shop
  assert.equal(retained.totalKrw.getSnapshot(), 52000)
  assert.equal(borrowed.controller.getSnapshot().shop.rows[0].totalKrw, 52000)
  offer = tasks.shop.getSnapshot().actions[0]
  assert.equal(offer.action, 'market.adjust')
  if (path === 'disconnect') links[origin].disconnect(code)
  else links[origin].packet(packet(origin, code))
  await app.close()
  inspect('after')
  const outcomes = await Promise.all(attempts)
  borrowed.close()

  for (const stage of ['app', 'link', 'child', 'close', 'after']) {
    assert.equal(observed.filter(o => o.stage === stage).length, stage === 'after' ? 1 : 3, stage)
  }
  assert.equal(outcomes.length, 3 * observed.length)
  assert.deepEqual(observed.filter(o => !o.empty), [])
  assert.deepEqual(sends, [])
  assert.deepEqual(outcomes.filter(o => o.actual !== o.expected), [])
  return { checks: observed.length, attempts: outcomes.length, sends: sends.length }
}

function* schedules() {
  for (const registration of orders)
    for (const activation of orders)
      for (const origin of slots)
        for (const path of paths)
          for (const code of causes)
            for (const early of [true, false])
              yield { registration, activation, origin, path, code, early }
}

const totals = { schedules: 0, checks: 0, attempts: 0, sends: 0 }
for (const schedule of schedules()) {
  try {
    const result = await run(schedule)
    totals.schedules++
    for (const key of ['checks', 'attempts', 'sends']) totals[key] += result[key]
  } catch (cause) {
    throw new Error('Failed schedule ' + JSON.stringify(schedule), { cause })
  }
}
assert.equal(totals.schedules, 864)
console.log(JSON.stringify({ ok: true, ...totals }))
