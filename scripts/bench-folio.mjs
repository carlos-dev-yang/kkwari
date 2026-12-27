// Measure the user-facing development launch path. Every write reaches a
// disposable Go service. No fixture, direct in-memory or simulated transport.
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { compile } from './compile.mjs'
import { machine, ms, round, distribution } from './stats.mjs'
import { stream } from '../tests/folio/wire.mjs'
const samples = Number(process.env.FOLIO_SAMPLES ?? 40)
assert.ok(Number.isInteger(samples) && samples >= 10 && samples <= 500)
const dir = mkdtempSync(join(tmpdir(), 'folio-cost-')),
  file = join(dir, 'data.json')
const started = ms()
const rust = compile()
const { startFolio } = await import('../server/folio/site.mjs')
const traffic = []
const app = await startFolio({
  file,
  clock: false,
  trace: (e) => {
    if (e.type === 'http') traffic.push(e)
  },
})
const startup = round(ms() - started)
const opened = []
const times = { opens: [], single: [], allReaders: [], go: [], pulse: [] }
try {
  const origin = app.urls.seoyun
  async function open(screen = 'shop') {
    const start = ms()
    const c = await stream(origin, screen)
    times.opens.push(ms() - start)
    opened.push(c)
    return c
  }
  const writer = await open()
  async function change(i, readers = [], bucket) {
    const t = ms()
    const adding = i % 2 === 0
    const after = await writer.send('market.adjust', { sku: 'blue', direction: adding ? 'add' : 'remove' })
    const row = after.rows[0]
    assert.equal(row.totalKrw, adding ? 31000 : 0)
    if (bucket) {
      bucket.push(ms() - t)
      times.go.push(traffic.findLast((e) => e.action === 'market.adjust').elapsedMs)
    }
    if (readers.length) {
      const versions = await Promise.all(
        readers.map((c) => c.until((v) => v.rows[0]?.sequence >= row.sequence)),
      )
      if (bucket) times.allReaders.push(ms() - t)
      for (const snapshot of versions) assert.deepEqual(snapshot.rows[0].products, row.products)
    }
  }
  for (let i = 0; i < 4; i++) await change(i)
  for (let i = 0; i < samples; i++) await change(i, [], times.single)
  const readers = []
  for (let i = 0; i < 8; i++) readers.push(await open())
  const ack = []
  for (let i = 0; i < samples; i++) await change(i, readers, ack)
  const live = await open('live')
  for (let i = 0; i < samples; i++) {
    const t = ms()
    const frame = await live.send('pulse.read', { minutes: [1, 5, 15][i % 3] })
    times.pulse.push(ms() - t)
    assert.equal(frame.rows[0].points.length, 60)
  }
  const db = JSON.parse(readFileSync(file))
  assert.equal(Object.keys(db.Operations).length, samples * 2 + 4)
  assert.equal(writer.read().rows[0].orders.length, 0)
  assert.deepEqual(db.Carts.seoyun.Items, {})
  const results = Object.fromEntries(
    Object.entries({ ...times, ackWithReaders: ack }).map(([k, v]) => [k, distribution(v)]),
  )
  console.log(
    JSON.stringify({
      ok: true,
      mode: 'local native, serial real HTTP writes, no paint',
      machine: machine(),
      go: execFileSync('go', ['version'], { encoding: 'utf8' }).trim(),
      samples,
      rust,
      startupMs: startup,
      readers: readers.length,
      ms: results,
      apiRequests: traffic.length,
      frames: opened.reduce((total, c) => total + c.frames(), 0),
      databaseBytes: statSync(file).size,
    }),
  )
} finally {
  opened.forEach((c) => c.close())
  await app.close()
  rmSync(dir, { recursive: true, force: true })
}
