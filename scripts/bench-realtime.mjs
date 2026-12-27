// Local event-to-observer latency, not network capacity or time to paint.
// Each target gets independent actors, a new file and the same input series.
import { distribution, machine, ms, round } from './stats.mjs'
import { demo, send, row, until } from '../tests/realtime/helper.mjs'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

const viewers = 16,
  samples = 60,
  warmup = 6
const sku = (index) => ['blue', 'coast', 'sun'][index % 3]
async function exercise(target) {
  let cleanup
  const app = await demo({ after: (fn) => (cleanup = fn) }, { target })
  const via = ['ws', 'sse']
  try {
    const start = ms()
    const [a, b, ...wall] = await Promise.all([
      app.connect('seoyun', 'ws'),
      app.connect('daon', 'sse'),
      ...Array.from({ length: viewers }, (_, i) => app.connect('wall', via[i % 2])),
    ])
    const opening = round(ms() - start)
    const misses = [],
      watched = Array(viewers).fill(0)
    let trial
    const slow = wall[0].changes()
    const stops = wall.map((c, index) =>
      c.watch((v) => {
        const data = v.rows[0]
        if (!data || v.busy) return
        if (data.sequence < watched[index]) misses.push('rollback')
        watched[index] = data.sequence
        if (!trial || data.sequence !== trial.sequence || trial.delivered.has(index)) return
        const time = ms() - trial.started
        trial.delivered.set(index, time)
        if (trial.delivered.size === viewers) trial.done.resolve()
      }),
    )
    const settle = [],
      last = [],
      each = { ws: [], sse: [] },
      writes = { ws: [], sse: [] }
    for (let i = 0; i < samples + warmup; i++) {
      const round = (trial = {
        sequence: i + 2,
        delivered: new Map(),
        done: Promise.withResolvers(),
        started: ms(),
      })
      const writer = i % 2 ? b : a
      const operation = await send(writer, 'cast', { sku: sku(i) })
      const latency = ms() - round.started
      assert.equal(operation.rows[0].sequence, round.sequence)
      const guard = setTimeout(() => round.done.reject(Error('Missing wall ' + i)), 7000)
      try {
        await round.done.promise
      } finally {
        clearTimeout(guard)
      }
      const times = [...round.delivered.values()]
      assert.ok(wall.every((c) => row(c).sequence === round.sequence && row(c).total === Math.min(2, i + 1)))
      if (i >= warmup) {
        settle.push(latency)
        writes[via[i % 2]].push(latency)
        last.push(Math.max(...times))
        for (const [index, time] of round.delivered) each[via[index % 2]].push(time)
      }
    }
    assert.equal((await slow.next()).value.rows[0].sequence, 1 + samples + warmup)
    assert.equal(app.count('wall'), viewers)
    // Detach every callback. Leave the one-slot iterator unread for the entire burst.
    trial = null
    for (const off of stops) off()
    const burst = 40,
      before = ms()
    await Promise.all(
      [a, b].map(async (c, j) => {
        for (let i = 0; i < burst; i++) {
          const op = await send(c, 'cast', { sku: sku(samples + warmup + i * 2 + j) })
          assert.equal(op.code, undefined)
        }
      }),
    )
    const expected = 1 + samples + warmup + 2 * burst
    await until(
      () => wall.every((c) => row(c)?.sequence === expected),
      'all detached replicas catch up',
      10000,
    )
    const burstMs = ms() - before
    const values = []
    for (const c of wall) c.watch((v) => values.push(v.rows[0]?.sequence))()
    assert.deepEqual(values, Array(viewers).fill(expected))
    assert.equal((await slow.next()).value.rows[0].sequence, expected)
    await slow.return()
    assert.equal(app.db().Receipts.length, expected - 1)
    assert.equal(app.events.filter((e) => e.type === 'request').length, expected - 1)
    assert.equal(app.logs.filter((l) => l.kind === 'retry').length, 0)
    assert.deepEqual(misses, [])
    assert.equal(app.count('wall'), viewers)
    const idleStart = app.events.length
    await delay(1100)
    const idle = app.events.length - idleStart
    assert.equal(idle, 0, 'no idle upstream operations between heartbeats')
    return {
      target,
      openingMs: opening,
      settlementMs: distribution(settle),
      byWriter: { ws: distribution(writes.ws), sse: distribution(writes.sse) },
      slowestReaderMs: distribution(last),
      byReader: { ws: distribution(each.ws), sse: distribution(each.sse) },
      detached: {
        concurrentWriters: 2,
        operations: burst * 2,
        elapsedMs: round(burstMs),
        finalSequence: expected,
        matchingReaders: values.length,
        slowIteratorBuffered: 1,
      },
      receipts: app.db().Receipts.length,
      rollbacks: misses.length,
      reconnects: 0,
      idleSampleMs: 1100,
      idleActivity: idle,
    }
  } finally {
    await cleanup()
  }
}
const runs = []
for (const target of ['native', 'wasm']) runs.push(await exercise(target))
console.log(
  JSON.stringify({ ok: true, machine: machine(), when: new Date(), viewers, samples, warmup, runs }),
)
