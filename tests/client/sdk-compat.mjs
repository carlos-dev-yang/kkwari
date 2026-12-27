// Empty renderer, shipped SDK, Worker, Wasm and Go. Import two distinct
// public modules in both orders. Only their exported values are shared.
import assert from 'node:assert/strict'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { suite, until } from './support.mjs'

const entry = '/assets/kkwari.js'

async function start(page, oldFirst) {
  const result = await page.evaluate(async ({ entry, oldFirst }) => {
    const first = await import(oldFirst ? '/assets/relay.js' : entry)
    const other = await import(oldFirst ? entry : '/assets/relay.js')
    const start = oldFirst ? first.startRelay : first.startKkwari
    const again = oldFirst ? other.startKkwari : other.startRelay
    const errorCode = (e) => {
      if (!(e instanceof first.RelayError && e instanceof other.KkwariError) || e.name !== 'KkwariError') throw e
      return e.code
    }
    let getterReads = 0
    const invalid = await start('shop', {
      get transport() { getterReads++; return 'unsupported' },
    }).catch(errorCode)
    const events = []
    const options = oldFirst ? Object.create(null) : {}
    options.observe = (event) => events.push(event)
    const opening = start('shop', options)
    const duplicate = await again('room').catch(errorCode)
    const owner = await opening
    const ready = events.find((event) => event.type === 'ready')
    const compile = events.find((event) => event.type === 'compile')
    const a = first.readers(owner.controller).shop
    const b = other.readers(owner.controller).shop
    const seen = [[], []]
    const stop = [a, b].map((shop, i) => shop.totalKrw.watch((n) => seen[i].push(n)))
    for (const off of stop) off()
    const receipt = await a.view.getSnapshot().mutate.adjust({ sku: 'blue', direction: 'add' })
    const attached = []
    b.totalKrw.watch((n) => attached.push(n))()
    const query = a.query.orderHistory
    const history = await query()
    const adjust = b.view.getSnapshot().mutate.adjust
    const current = owner.controller.isCurrent(receipt)
    const accepted = await other.confirmed(receipt)
    globalThis.consumer = { owner, again, first, other, a, b, query, adjust, errorCode, events, receipt }
    return {
      distinct: first !== other, current, accepted, invalid, getterReads,
      names: [Object.keys(first), Object.keys(other)],
      same: start === again && first.RelayError === other.KkwariError &&
        Object.keys(first).every((key) => first[key] === other[key]),
      name: first.RelayError.name, duplicate, ready: Object.keys(ready).sort(),
      compile: Object.keys(compile).sort(),
      identity: Object.keys(ready.identity).sort(), owner: Object.keys(owner).sort(),
      samePort: a.query === b.query && a.query === owner.controller.query,
      seen, attached, total: receipt.rows[0].totalKrw, history: history.entries,
    }
  }, { entry, oldFirst })
  const names = ['KkwariError', 'RelayError', 'confirmed', 'guidance', 'readers', 'startKkwari', 'startRelay']
  assert.deepEqual(result, {
    distinct: true, current: true, accepted: true, names: [names, names], invalid: 'INVALID_INPUT', getterReads: 0,
    same: true, name: 'KkwariError', duplicate: 'DUPLICATE_OWNER',
    ready: ['identity', 'tab', 'type'], identity: ['accounts', 'actor', 'links'],
    compile: ['decoded', 'id', 'readyMs', 'source', 'tab', 'type', 'wire'],
    owner: ['close', 'controller'], samePort: true,
    seen: [[0], [0]], attached: [31000], total: 31000, history: [],
  })
  assert.equal(page.workers().length, 1)
  const { same, samePort, duplicate, total, attached, current, accepted, distinct, invalid, getterReads } = result
  return { same, samePort, duplicate, total, attached, distinct, invalid, getterReads, receipt: { current, accepted } }
}

async function retire(page, reason) {
  if (reason === 'FORBIDDEN') {
    // Change the credential on one real request. Only Go supplies the 401.
    await page.route('**/v1/orders', (r) =>
      r.continue({ headers: { ...r.request().headers(), authorization: 'invalid-demo-header' } }), { times: 1 })
    const denied = page.waitForResponse((r) => r.url().endsWith('/v1/orders') && r.status() === 401)
    assert.equal(await page.evaluate(() => consumer.query().catch(consumer.errorCode)), reason)
    await denied
  } else await page.evaluate(() => consumer.owner.close())
  await until(() => page.workers().length === 0, 'the owning Worker terminated')
}

await suite(async ({ create, logs, db }) => {
  const outcomes = []
  for (const [actor, oldFirst, reason] of [['daon', true, 'CLOSED'], ['seoyun', false, 'FORBIDDEN']]) {
    const page = await create(actor, 'room')
    const before = logs().length
    const initial = await start(page, oldFirst)
    const calls = logs().slice(before)
    const actions = {}
    for (const [kind, path] of [['GET', '/v1/session'], ['GET', '/v1/store'], ['PUT', '/v1/cart'], ['GET', '/v1/orders']]) {
      const count = calls.filter((row) => row.path === path && row.kind === kind).length
      assert.equal(count, 1, path)
      actions[kind + ' ' + path] = count
    }
    const saved = db()
    assert.deepEqual(saved.Carts[actor].Items, { blue: 1 })
    await retire(page, reason)
    const cut = logs().length
    const outcome = await page.evaluate(async () => {
      const { owner, again, first, other, a, b, query, adjust, events, errorCode, receipt } = consumer
      const after = { current: owner.controller.isCurrent(receipt), accepted: await other.confirmed(receipt) }
      const late = [first, other].map((sdk) => sdk.readers(owner.controller).shop)
      const cleared = [a, b, ...late].every(({ totalKrw, view }) =>
        totalKrw.getSnapshot() === undefined && totalKrw.getServerSnapshot() === undefined &&
        view.getSnapshot() === undefined)
      const results = await Promise.all([
        adjust({ sku: 'blue', direction: 'add' }), query(), ...late.map((r) => r.query.orderHistory()),
      ].map((p) => p.catch(errorCode)))
      await owner.close()
      const restart = await again('shop').catch(errorCode)
      return { cleared, results, restart, after, terminal: events.filter((e) => e.type === 'terminal').map((e) => e.code) }
    })
    assert.deepEqual(outcome, {
      after: { current: false, accepted: true },
      cleared: true, results: Array(4).fill(reason), restart: 'DUPLICATE_OWNER',
      terminal: reason === 'CLOSED' ? [] : [reason],
    })
    assert.deepEqual(logs().slice(cut), [])
    assert.deepEqual(db(), saved)
    outcomes.push({ oldFirst, ...initial, actions, stored: saved.Carts[actor].Items.blue,
      ...outcome, requestsAfterEnd: logs().length - cut })
  }
  return { entry, outcomes }
}, {
  custom: { key: 'room', ready() {} },
  prepare(dir) {
    const file = join(dir, 'site/room.html')
    writeFileSync(file, '<!doctype html><html lang="ko"><meta charset="utf-8"><title>꽈리</title>' +
      '<link rel="icon" href="/layers.svg"><main></main></html>')
    rmSync(file + '.gz', { force: true })
  },
  faults: ['history'],
})
