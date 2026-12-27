// Interrupt only the notification path. All events and REST responses come
// from a real Go process. The test never supplies a synthetic cart or order.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { interruptible } from './interruptible.mjs'
import { openNodeStream } from '../../node/live-link.mjs'
import { until, row } from './helper.mjs'

async function setup(t) {
  const app = await interruptible(t, 900)
  const logs = []
  const open = async (transport) => {
    const owner = await openNodeStream({
      origin: app.urls.seoyun,
      base: '/shop',
      transport,
      backoff: 40,
      trace: (e) => logs.push({ transport, ...e }),
    })
    t.after(owner.close)
    return owner
  }
  const ws = await open('ws'),
    sse = await open('sse')
  return {
    ws,
    sse,
    logs,
    ...app,
  }
}
const adjust = (c) => c.getSnapshot().actions.find((a) => a.action === 'market.adjust')

test('a silent upstream expires old offers even if the client socket stays open, then a fresh task catches up once', async (t) => {
  const { ws, sse, hold, release, connections, writes, logs, db } = await setup(t)
  const prior = adjust(sse.controller)
  hold()
  await ws.controller.send(adjust(ws.controller), { sku: 'blue', direction: 'add' })
  assert.equal(db().Carts.seoyun.Items.blue, 1)
  assert.equal(row(sse.controller).totalKrw, 0)
  // No renderer, no polling read of the Go API during the blackout.
  await until(
    () => logs.some((e) => e.kind === 'retry' && e.transport === 'sse'),
    'stale source was not signalled',
    3000,
  )
  assert.equal(sse.inspect().observers, 0)
  assert.equal(sse.controller.getSnapshot().code, 'RECONNECTING')
  assert.deepEqual(sse.controller.getSnapshot().rows, [])
  assert.deepEqual(sse.controller.getServerSnapshot().actions, [])
  // At least one opening attempt reaches the host while upstream is stale.
  await until(
    () => ['sse', 'ws'].every((x) => logs.filter((e) => e.transport === x && e.kind === 'retry').length >= 2),
    'unavailable task should be retryable',
    1500,
  )
  release()
  await until(
    () => [sse, ws].every((o) => row(o.controller)?.totalKrw === 31000),
    'catch-up from real Go values',
    4500,
  )
  await assert.rejects(sse.controller.send(prior, { sku: 'blue', direction: 'add' }), { code: 'STALE_VIEW' })
  assert.equal(writes(), 1)
  assert.ok(connections() >= 2)
  assert.ok([ws, sse].every((o) => o.inspect().generation > 1))
  assert.equal(
    logs.some((e) => e.code === 'INVALID_RESPONSE'),
    false,
  )
})
test('revoking the Go notice credential clears both live projections with a terminal denial', async (t) => {
  const { ws, sse, hub, deny, logs } = await setup(t)
  deny()
  hub.disconnect()
  await until(
    () => [ws, sse].every((o) => o.controller.getSnapshot().code === 'FORBIDDEN'),
    'Go denied the notification key',
    2300,
  )
  for (const owner of [ws, sse]) {
    assert.equal(owner.inspect().connected, false)
    assert.deepEqual(owner.controller.getSnapshot().rows, [])
    assert.deepEqual(owner.controller.getSnapshot().actions, [])
    assert.deepEqual(owner.controller.getServerSnapshot().rows, [])
  }
  assert.equal(logs.filter((e) => e.kind === 'retry').length, 0)
})

test('closing a notification owner also terminates already issued UI operations', async (t) => {
  const { ws, sse, hub } = await setup(t)
  await hub.close()
  await until(
    () => [ws, sse].every((o) => o.controller.getSnapshot().code === 'CLOSED'),
    'hub closed its owned controller tasks',
    1500,
  )
  for (const owner of [ws, sse]) {
    assert.deepEqual(owner.controller.getSnapshot().rows, [])
    assert.equal(owner.inspect().connected, false)
  }
})
