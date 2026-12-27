// The tab, not a renderer, owns startup and all attached ports. Use real
// MessageChannels and the real controller. Only the Worker reply is scripted.
import assert from 'node:assert/strict'
import test from 'node:test'
import { connectTab } from '../../client/browser.mjs'

const first = JSON.stringify({
  protocol: 'relay.stream/2',
  id: 'start',
  seq: 1,
  kind: 'view',
  view: {
    protocol: 'relay.view/1',
    lang: 'ko',
    revision: 'r1',
    rows: [{ totalKrw: 0 }],
    columns: [],
    actions: [{ access: 'write', action: 'market.adjust' }],
    busy: false,
  },
})

function fixture(t) {
  const ports = [],
    terminals = [],
    commands = []
  let terminations = 0
  const worker = {
    terminate() {
      terminations++
    },
    postMessage({ key }, [port]) {
      ports.push(port)
      if (key === 'shop') port.postMessage(first)
    },
  }
  const tab = connectTab(worker, (e) => {
    if (e.type === 'terminal') terminals.push(e.code)
    if (e.type === 'command') commands.push(e.action)
  })
  t.after(() => {
    tab.close()
    for (const port of ports) port.close()
  })
  return {
    tab,
    worker,
    ports,
    ready: () => worker.onmessage({ data: { type: 'ready', identity: {} } }),
    check(code) {
      assert.equal(terminations, 1)
      assert.deepEqual(terminals, code ? [code] : [])
      assert.deepEqual(commands, [])
    },
  }
}

test('a silent Worker is terminated exactly once and a late ready cannot reopen the tab', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { tab, worker, check } = fixture(t)
  const late = worker.onmessage
  t.mock.timers.tick(9500)
  await assert.rejects(tab.ready, { code: 'TIMEOUT' })
  late({ data: { type: 'ready', identity: {} } })
  await assert.rejects(tab.open({ base: '/shop', transport: 'ws' }), { code: 'TIMEOUT' })
  tab.close()
  check('TIMEOUT')
})

test('a delayed second task closes the first task and every active reader without sending', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { tab, ports, ready, check } = fixture(t)
  ready()
  await tab.ready
  const shop = await tab.open({ base: '/shop', transport: 'ws' })
  const { controller } = shop
  const offer = controller.getSnapshot().actions[0]
  const totals = []
  controller.watch((v) => totals.push(v.rows[0]?.totalKrw))
  controller.select((v) => v.busy).watch(() => {})
  assert.equal(shop.inspect().observers, 2)
  const second = tab.open({ base: '/live', transport: 'sse' })
  t.mock.timers.tick(15000)
  await assert.rejects(second, { code: 'TIMEOUT' })
  ports[1].postMessage(first)
  assert.equal(shop.inspect().observers, 0)
  assert.equal(shop.inspect().connected, false)
  assert.deepEqual(totals, [0, undefined])
  assert.deepEqual(controller.getSnapshot().actions, [])
  await assert.rejects(controller.send(offer, {}), { code: 'TIMEOUT' })
  check('TIMEOUT')
})

test('dropping the last reader does not stop a healthy task or create another port', async (t) => {
  const { tab, ready, ports, check } = fixture(t)
  ready()
  await tab.ready
  const shop = await tab.open({ base: '/shop', transport: 'ws' })
  const snapshots = []
  const attach = () => shop.controller.watch((v) => snapshots.push(v))
  const detach = attach()
  detach()
  assert.equal(shop.inspect().observers, 0)
  assert.equal(shop.inspect().connected, true)
  const detachAgain = attach()
  assert.equal(snapshots[1], snapshots[0])
  assert.equal(ports.length, 1)
  detachAgain()
  tab.close()
  check()
})

test('cancelling one pending opener is not a failure of an already live task', async (t) => {
  const { tab, ready, check } = fixture(t)
  ready()
  await tab.ready
  const shop = await tab.open({ base: '/shop', transport: 'ws' })
  const life = new AbortController()
  const second = tab.open({ base: '/live', transport: 'sse', signal: life.signal })
  life.abort()
  await assert.rejects(second, { code: 'CLOSED' })
  assert.equal(shop.inspect().connected, true)
  assert.equal(shop.controller.getSnapshot().rows[0].totalKrw, 0)
  tab.close()
  check()
})

test('a Worker that closes before the first view is a failed start, not a caller cancellation', async (t) => {
  const { tab, ports, ready, check } = fixture(t)
  ready()
  await tab.ready
  const live = tab.open({ base: '/live', transport: 'sse' })
  ports[0].postMessage({ failure: 'CLOSED' })
  await assert.rejects(live, { code: 'CLOSED' })
  check('WORKER_FAILED')
})
