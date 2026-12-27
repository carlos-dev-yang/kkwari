import assert from 'node:assert/strict'
import { site, until } from '../../tests/client/support.mjs'
import { gate } from '../../tests/client/network.mjs'
import { diagnose, inspect, loaded, observe, saved, transfers, verifyCalls } from './judge.mjs'

const ready = p => p.waitForFunction(() => window.probe?.ready !== undefined)
const enabled = (p, key) => p.locator('#' + key + ':enabled').waitFor()
const hit = (p, key) => p.evaluate(key => {
  const button = document.getElementById(key)
  if (!button || button.disabled) throw Error('unavailable ' + key)
  button.click()
}, key)
async function rejectOld(p) {
  await p.evaluate(() => {
    probe.refusal = null
    probe.old().then(
      () => { probe.refusal = 'accepted' },
      error => { probe.refusal = error.code ?? error.message },
    )
  })
  await p.waitForFunction(() => probe.refusal)
  assert.equal(await p.evaluate(() => probe.refusal), 'STALE_VIEW')
}

async function prices(p, peer, server, auditFrames) {
  const n = server.logs().length
  await hit(p, 'review')
  await enabled(p, 'order')
  await inspect(p, 1, { review: true })
  await hit(p, 'back')
  await enabled(p, 'review')
  await inspect(p, 1)
  // Capture a live offer. Do not consume it by going back before the SSE.
  await hit(p, 'review')
  await enabled(p, 'order')
  await p.evaluate(() => { probe.old = probe.order })
  assert.deepEqual(server.logs().slice(n), [])

  await peer.goto(server.origins.seoyun + '/shop')
  await ready(peer)
  await inspect(peer, 1)
  // Keep interception active as each one-shot route is consumed.
  await p.route('**/v1/**', r => r.fallback())
  const delayed = await gate(p, '**/v1/store')
  try {
    await hit(peer, 'add')
    await peer.locator('[data-total]').filter({ hasText: '56000' }).waitFor()
    await inspect(peer, 2)
    await delayed.captured()
    await p.locator('article[data-refreshing=true]').waitFor()
    await inspect(p, 1, { review: true, refresh: true })
    // Extra DOM checks only in the untimed control. A transient busy frame
    // may disable everything, but it must never expose a stale write.
    if (auditFrames) await p.evaluate(() => {
      probe.unsafe = false
      probe.audit = new MutationObserver(() => {
        if (document.querySelector('#order:enabled, #add:enabled')) probe.unsafe = true
      })
      probe.audit.observe(document.querySelector('article'), { attributes: true, childList: true, subtree: true })
    })
    const start = server.logs().length
    await rejectOld(p)
    await hit(p, 'back')
    await enabled(p, 'review')
    await inspect(p, 1, { refresh: true })
    await p.evaluate(() => { probe.measuring = true })
    for (let i = 0; i < 5; i++) {
      await hit(p, 'review')
      await enabled(p, 'back')
      await inspect(p, 1, { refresh: true, review: true })
      await hit(p, 'back')
      await enabled(p, 'review')
      await inspect(p, 1, { refresh: true })
    }
    assert.deepEqual(server.logs().slice(start), [])
    assert.deepEqual(await p.evaluate(() => {
      probe.measuring = false
      return [probe.review.length, probe.back.length]
    }), [5, 5])
    if (auditFrames) assert.equal(await p.evaluate(() => {
      probe.audit.disconnect()
      return probe.unsafe
    }), false)
    saved(server.db(), 0)
  } finally {
    await delayed.release()
  }
  await enabled(p, 'add')
  await inspect(p, 2)
  await hit(p, 'review')
  await enabled(p, 'order')
  await inspect(p, 2, { review: true })
  await rejectOld(p)
  saved(server.db(), 0)
  assert.equal(server.logs().filter(x => x.path === '/v1/orders').length, 0)
}

// A new, legitimate order can be both as expensive and more recent.
async function another(peer, server) {
  await peer.locator('[data-units]').filter({ hasText: '0' }).waitFor()
  await inspect(peer, 0, { orders: saved(server.db(), 1) })
  for (const units of [1, 2]) {
    await hit(peer, 'add')
    await peer.locator('[data-units]').filter({ hasText: String(units) }).waitFor()
    await enabled(peer, 'add')
  }
  await hit(peer, 'review')
  await enabled(peer, 'order')
  await hit(peer, 'order')
  await peer.locator('[data-ack=성공]').waitFor()
  await inspect(peer, 0, { orders: saved(server.db(), 2).reverse(), ack: '성공' })
}

async function detached(p) {
  await p.waitForFunction(() => !probe.mounted && !probe.readers)
  assert.equal(await p.locator('article').count(), 0)
}

async function recover(p, peer, server, trace, mode) {
  const remove = mode !== 'kept'
  const competing = mode === 'other'
  const count = competing ? 2 : 1
  const lost = await gate(p, '**/v1/orders', { drop: true, hold: true })
  const first = await gate(p, '**/v1/store/operations/*', { drop: true, hold: true })
  const before = performance.now()
  let number
  try {
    await hit(p, 'order')
    await lost.captured()
    number = saved(server.db(), 1)[0]
    verifyCalls(trace, server.db(), 0, number)
    if (remove) {
      await hit(p, 'toggle')
      await detached(p)
    }
    await lost.release()
    await first.captured()
    assert.equal(await p.evaluate(() => probe.ack), '확인 중')
    if (remove) await detached(p)
    await first.release()
  } finally {
    await lost.release()
    await first.release()
  }
  await p.waitForFunction(() => probe.peek()?.includes('status'))
  if (competing) await another(peer, server)
  verifyCalls(trace, server.db(), 1, number)
  assert.equal(await p.evaluate(() => probe.ack), '확인 중')
  const n = server.logs().length
  if (remove) {
    await detached(p)
    await hit(p, 'toggle')
  }
  await enabled(p, 'status')
  if (remove) {
    assert.deepEqual(await p.evaluate(() => probe.first), {
      actions: ['status'], total: 56000, ack: '확인 중',
    })
  }
  await inspect(p, 2, { pending: true, ack: '확인 중' })
  assert.deepEqual(server.logs().slice(n), [])
  const manual = await gate(p, '**/v1/store/operations/*')
  const check = performance.now()
  try {
    await hit(p, 'status')
    await manual.captured()
    verifyCalls(trace, server.db(), 2, number)
    assert.equal(await p.evaluate(() => probe.ack), '확인 중')
  } finally {
    await manual.release()
  }
  await p.waitForFunction(() => probe.ack === '성공' && document.querySelector('[data-checked]').textContent)
  const done = performance.now()
  const orders = saved(server.db(), count).reverse()
  await inspect(p, 0, { orders, checked: number, ack: '성공' })
  const calls = server.logs()
  const orderPosts = calls.filter(x => x.path === '/v1/orders' && x.kind === 'POST').length
  const lookups = calls.filter(x => x.path === '/v1/store/operations/:id').length
  assert.equal(orderPosts, count)
  assert.equal(lookups, 2)
  const confirmed = await p.locator('[data-checked]').textContent()
  const key = verifyCalls(trace, server.db(), 2, number)
  assert.equal(p.workers()[0], trace.workers[0])
  const after200 = await transfers(trace)
  await otherAccount(p.context(), server.origins.daon, orders, key)
  const db = server.db()
  const position = saved(db, count).indexOf(confirmed) + 1
  // Save observations, not keys or account identifiers. The list in the UI
  // is newest first, but Go appends records in the order they were stored.
  const storage = {
    amountsKrw: db.Orders.map(order => order.Amount),
    receipts: Object.values(db.Operations).filter(op => op.Outcome === 'order').length,
    confirmedPosition: position, orderPosts, lookups,
  }
  return { recoveryMs: done - before, checkMs: done - check, after200, storage }
}

async function otherAccount(context, origin, orders, key) {
  const other = await context.newPage()
  await other.goto(origin + '/shop')
  await ready(other)
  await inspect(other, 0)
  // Independent Go reads, even if Chromium has discarded the Worker's
  // response body by the time a DevTools consumer tries to retrieve it.
  const store = await fetch(origin + '/v1/store')
  assert.equal(store.status, 200)
  const packet = await store.json()
  assert.deepEqual(packet.orders, [])
  const answer = await fetch(origin + '/v1/store/operations/' + key)
  assert.equal(answer.status, 404)
  const text = [await other.innerText('body'), JSON.stringify(packet), await answer.text()].join('\n')
  for (const order of orders) assert.ok(!text.includes(order))
  assert.ok(!text.includes(key))
}

export async function trial(browser, prepare, id, mode) {
  const start = performance.now()
  const server = await site({ prepare })
  let context, stage = 'open', result
  try {
    context = await browser.newContext()
    context.setDefaultTimeout(5000)
    const p = await context.newPage()
    const trace = observe(p)
    const nav = performance.now()
    await p.goto(server.origins.seoyun + '/shop')
    await ready(p)
    await inspect(p, 0)
    assert.equal(await p.evaluate(() => probe.readers), id === 'A' ? 0 : 1)
    await until(() => server.logs().some(x => x.path === '/v1/changes/stream'), 'SSE started')
    const bytes = loaded(id, server.logs())
    stage = 'one print'
    await hit(p, 'add')
    await enabled(p, 'review')
    diagnose(await inspect(p, 1))
    const diagnosticMs = performance.now() - nav
    stage = 'delayed quote'
    const peer = await context.newPage()
    await prices(p, peer, server, mode === 'other')
    if (mode !== 'other') await peer.close()
    stage = 'lost reply'
    const recovery = await recover(p, peer, server, trace, mode)
    const timing = await p.evaluate(() => ({
      readyMs: probe.ready, review: probe.review, back: probe.back,
      compileMs: probe.compile?.ms, source: probe.compile?.source, initMs: probe.initMs,
    }))
    if (id === 'C') assert.equal(timing.source, 'fetch')
    result = { id, mode, bytes, ...timing, diagnosticMs, ...recovery }
  } catch (e) {
    console.error(id, mode, stage, server.logs().map(r => r.kind + ' ' + r.path))
    throw e
  } finally {
    await context?.close()
    await server.close()
  }
  return { ...result, runMs: performance.now() - start }
}
