// Release client path. No mocks, HTTP, DOM, Worker messaging or simulated time
// are included in the local dispatch and read measurements.
import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { readFileSync } from 'node:fs'
import { engines, root, manifest, active } from '../node/cores.mjs'
import { connect } from '../runtime/client.mjs'
import { createHost } from '../runtime/host.mjs'
import { distribution, ms, machine, round } from './stats.mjs'

const N = Number(process.env.KKWARI_DISPATCHES ?? 3000)
assert.ok(Number.isInteger(N) && N >= 100 && N <= 100000)
const release = readFileSync(root + 'dist/release', 'utf8').trim()
const asset = (path) => readFileSync(root + 'dist/site/assets/' + release + '/' + path)
const binaries = {}
for (const [name, path] of Object.entries({
  client: 'dist/engine.wasm',
  labOnly: 'dist/guard.wasm',
  native: 'target/release/kkwari-native',
})) {
  const bytes = readFileSync(root + path)
  binaries[name] = { bytes: bytes.length, gzip9: gzipSync(bytes, { level: 9 }).length }
}
const result = {
  machine: machine(),
  date: new Date(),
  unit: 'ms',
  release,
  wireId: manifest.wireId,
  binaries,
  plainBindingBytes: asset('binding.mjs').length,
  labMetadataBytes: asset('manifest.mjs').length,
  workload:
    'edition.quote via JS client and host + frozen snapshot, compiled Rust. Native includes stdio. Wasm same thread. No I/O effect or rendering.',
  targets: {},
}

for (const target of ['native', 'wasm']) {
  const pool = engines()
  let effects = 0
  const open = () =>
    connect(
      createHost({
        core: pool.create(target),
        perform() {
          effects++
          throw Error('unexpected request')
        },
      }),
      {
        profile: active,
        scope: 'public',
        wireId: manifest.wireId,
      },
    )
  const start = ms()
  try {
    const session = await open()
    const firstOpen = round(ms() - start)
    const issue = () => session.dispatch('edition.quote', { copies: 101, inks: 2 })
    const sample = await issue()
    assert.equal(sample.quote.totalKrw, 15760)
    for (let i = 0; i < 200; i++) await issue()
    let views = 0
    const unsub = session.watch(() => views++)
    const times = []
    const initial = ms()
    for (let i = 0; i < N; i++) {
      const before = ms()
      const view = await issue()
      times.push(ms() - before)
      assert.equal(view.quote.totalKrw, 15760)
    }
    const totalMs = round(ms() - initial)
    unsub()
    await session.close()
    assert.equal(views, N + 1)
    assert.equal(effects, 0)
    const opens = []
    for (let i = 0; i < 50; i++) {
      const before = ms()
      const fresh = await open()
      opens.push(ms() - before)
      await fresh.close()
    }
    result.targets[target] = {
      firstOpen,
      warmedOpen: distribution(opens),
      dispatch: distribution(times),
      totalMs,
      effects,
    }
  } finally {
    pool.close()
  }
}
console.log(JSON.stringify(result, null, 2))
