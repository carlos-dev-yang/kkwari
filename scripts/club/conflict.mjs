// Independent expectations for competing commands and a disconnect
// before the browser receives a single byte of the HTTP response.
import assert from 'node:assert/strict'
import { openProbe, until } from './probe.mjs'

function checkOnce(ledger, amount, sku, remaining) {
  const db = ledger()
  assert.equal(db.Orders.length, 1)
  const orders = Object.values(db.Operations).filter((op) => op.Action === 'market.order')
  assert.equal(orders.length, 1)
  const order = db.Orders[0]
  assert.equal(order.Amount, amount)
  assert.equal(order.Stage, 'ordered')
  assert.equal(order.Number, orders[0].Subject)
  assert.equal(db.Available[sku], remaining)
  return order
}

async function review(c, sku, expected) {
  const row = await c.ok('market.adjust', { sku, direction: 'add' })
  assert.equal(row.totalKrw, expected)
  assert.equal((await c.ok('market.review')).reviewing, true)
}

export async function race({ browser, ...service }) {
  const clients = []
  try {
    for (const actor of ['mina', 'jun']) clients.push(await openProbe(browser, service, actor))
    await Promise.all(clients.map((c) => review(c, 'ink', 29000)))
    // Hold both writes after the Worker has decided to submit and before
    // Go can change inventory. Neither client knows which write arrives first.
    const barrier = clients.map((c) => c.link.hold('out:market.order'))
    const replies = clients.map((c) => c.link.hold('market.order'))
    const commands = Promise.all(clients.map((c) => c.submit('market.order')))
    commands.catch(() => {})
    await Promise.all(barrier.map((r) => r.reached()))
    assert.equal(service.ledger().Orders.length, 0)
    assert.equal(service.ledger().Available.ink, 1)
    for (const r of barrier) r.pass()
    const statuses = await Promise.all(replies.map((r) => r.reached()))
    assert.deepEqual([...statuses].sort(), [200, 409])
    const winner = statuses.indexOf(200),
      loser = 1 - winner
    const order = checkOnce(service.ledger, 29000, 'ink', 0)
    assert.equal(order.Account, ['mina', 'jun'][winner])
    replies[loser].pass()
    replies[winner].pass()
    const received = await commands
    assert.equal(received[winner].code, undefined)
    assert.equal(received[winner].row.outcome, 'order')
    assert.equal(received[winner].row.subject, order.Number)
    assert.equal(received[loser].code, 'STALE_RESOURCE')
    await until(async () => (await clients[loser].view('market'))?.shortage === true, 'loser sees shortage')
    const remaining = await clients[loser].view('market')
    assert.equal(remaining.units, 1)
    assert.equal(remaining.orders.length, 0)
    assert.equal(remaining.reviewing, false)
    assert.equal(await clients[loser].offered('market.order'), false)
    assert.equal(await clients[loser].offered('market.review'), false)
    for (const c of clients) {
      assert.equal(c.link.log.filter((s) => s.action === 'market.order').length, 1)
      assert.deepEqual(c.errors, [])
    }
    checkOnce(service.ledger, 29000, 'ink', 0)
    return {
      stock: [1, 0],
      contenders: 2,
      statuses: [200, 409],
      stored: 1,
      amountKrw: 29000,
      rejected: received[loser].code,
      shortage: remaining.shortage,
    }
  } finally {
    await Promise.all(clients.map((c) => c.close()))
  }
}

export async function resetBeforeHeaders({ browser, ...service }) {
  const c = await openProbe(browser, service, 'mina')
  try {
    await review(c, 'blue', 31000)
    const first = c.link.hold('market.order')
    const submitted = c.ok('market.order')
    submitted.catch(() => {})
    assert.equal(await first.reached(), 200)
    const expected = checkOnce(service.ledger, 31000, 'blue', 83)
    first.drop()
    const result = await submitted
    assert.equal(result.outcome, 'order')
    assert.equal(result.subject, expected.Number)
    const calls = c.link.log.filter((s) => ['market.order', 'market.status'].includes(s.action))
    assert.equal(calls[0].action, 'market.order')
    assert(calls.length >= 2)
    // A browser may transparently retry the same fetch on a reused
    // connection. No client may retry using a new transaction key.
    assert(calls[0].reference && calls.every((s) => s.reference === calls[0].reference))
    assert(calls.every((s, i) => s.action === 'market.order' || i === calls.length - 1))
    assert.equal(checkOnce(service.ledger, 31000, 'blue', 83).Number, expected.Number)
    assert.deepEqual(c.errors, [])
    return { http: calls.map((s) => s.action), references: 1, stored: 1, amountKrw: 31000 }
  } finally {
    await c.close()
  }
}
