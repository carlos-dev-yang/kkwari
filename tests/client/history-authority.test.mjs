import { test } from 'node:test'
import assert from 'node:assert/strict'
import { connectTab, openApp } from '../../client/browser.mjs'

// A room can receive the Worker failure first, or a sibling stream's end
// first. In both cases the shop must preserve why the application closed.
for (const source of ['tab', 'feed', 'shop', 'close']) {
  test('room queries preserve the terminal reason from ' + source, async (t) => {
    const links = new Map(), requests = []
    const worker = {
      terminate() {},
      postMessage({ type, key }, [port]) {
        if (type === 'relay.query/1') {
          if (port) requests.push(port)
          return
        }
        links.set(key, port)
        port.postMessage(JSON.stringify({
          protocol: 'relay.stream/2', id: key, seq: 1, kind: 'view',
          view: {
            protocol: 'relay.view/1', revision: 'r1', lang: 'ko',
            rows: [], columns: [], actions: [], busy: false,
          },
        }))
      },
    }
    const tab = connectTab(worker)
    t.after(() => {
      tab.close()
      for (const port of [...links.values(), ...requests]) port.close()
    })
    worker.onmessage({ data: { type: 'ready', identity: {} } })
    await tab.ready
    const task = (base) => (signal) => tab.open({ base, signal, transport: 'ws' })
    const room = await openApp({ feed: task('/feed'), shop: task('/shop') })
    const { orderHistory } = room.controller.query
    const pending = [orderHistory(), orderHistory()].map(resultCode)
    if (source === 'close') await room.close()
    else if (source === 'tab') worker.onmessage({ data: { type: 'error', code: 'FORBIDDEN' } })
    else links.get(source).postMessage(JSON.stringify({
      protocol: 'relay.stream/2', id: source, seq: 2, kind: 'end', code: 'FORBIDDEN',
    }))
    const code = source === 'close' ? 'CLOSED' : 'FORBIDDEN'
    assert.deepEqual(await Promise.all(pending), [code, code])
    await assert.rejects(orderHistory(), { code })
    assert.equal(requests.length, 2)
    assert.deepEqual(room.controller.getSnapshot(), {})
    await room.close()
  })
}

function resultCode(promise) {
  return promise.catch((e) => e.code)
}
