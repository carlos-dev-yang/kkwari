// Keep the Document/Worker FIFO real. Only the reader is controlled here.
// The Go and Wasm tests cover the individual values and HTTP cancellation.
import assert from 'node:assert/strict'
import { getEventListeners, once } from 'node:events'
import test from 'node:test'
import { isMainThread, parentPort, Worker } from 'node:worker_threads'
import { orderQueries } from '../../client/query.mjs'
import { serveQuery } from '../../client/query-worker.mjs'

if (!isMainThread) {
  const waiting = []
  let peak = 0, active = 0, started = 0, cancelled = 0
  function read({ cursor }, signal) {
    const job = Promise.withResolvers()
    started++
    peak = Math.max(peak, ++active)
    signal.addEventListener('abort', () => {
      cancelled++
      active--
    }, { once: true })
    // Even a cancelled request eventually replies, in reverse order.
    waiting.push(() => {
      if (!signal.aborted) active--
      job.resolve({ cursor })
    })
    return job.promise
  }
  parentPort.onmessage = ({ data, ports }) => {
    if (data !== 'release') return serveQuery(data, ports[0], read)
    while (waiting.length) waiting.pop()()
    parentPort.postMessage({ peak, active, started, cancelled })
  }
} else {
  test('a hundred cancellation bursts reuse slots before any old page arrives', async (t) => {
    const worker = new Worker(new URL(import.meta.url))
    t.after(() => worker.terminate())
    const owner = new AbortController()
    const { orderHistory } = orderQueries(worker, owner.signal)
    for (let n = 1; n <= 100; n++) {
      const call = (i, signal) => orderHistory({ cursor: n + '-' + i }, { signal })
        .then((page) => page.cursor, (e) => e.code)
      const a = new AbortController(), b = new AbortController()
      const pending = [call(0, a.signal), call(1), call(2, b.signal), call(3)]
      const overflow = Array.from({ length: 100 }, () => call(6))
      assert.deepEqual(await Promise.all(overflow), Array(100).fill('BUSY'))
      a.abort()
      pending.push(call(4))
      b.abort()
      pending.push(call(5))

      const report = once(worker, 'message')
      worker.postMessage('release')
      const [stats] = await report
      assert.deepEqual(stats, { peak: 4, active: 0, started: 6 * n, cancelled: 2 * n })
      assert.deepEqual(await Promise.all(pending), [
        'CANCELLED', n + '-1', 'CANCELLED', n + '-3', n + '-4', n + '-5',
      ])
      assert.equal(getEventListeners(owner.signal, 'abort').length, 0)
    }
  })
}
