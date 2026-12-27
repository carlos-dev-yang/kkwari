// Reuse is optional. When the browser keeps a slot, never accept a stale or
// different valid binary in that slot and never put business data there.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { suite, until } from './support.mjs'
const store = 'relay-static-modules-v1'
const moduleSources = (page) =>
  page.evaluate(() =>
    Object.fromEntries(
      performance
        .getEntriesByType('mark')
        .filter((m) => m.name.startsWith('kkwari.compile.'))
        .map((m) => [m.detail.id, m.detail.source]),
    ),
  )
const contents = (page) =>
  page.evaluate(async (name) => {
    const all = await caches.keys()
    if (!all.includes(name)) return {}
    const c = await caches.open(name),
      out = {}
    for (const req of await c.keys()) {
      const r = await c.match(req)
      if (!r) continue
      const key = new URL(req.url)
      if (key.origin !== location.origin || key.search || key.hash)
        throw Error('unstable or foreign cache key')
      const digest = await crypto.subtle.digest('SHA-256', await r.arrayBuffer())
      out[key.pathname] = btoa(String.fromCharCode(...new Uint8Array(digest)))
    }
    return out
  }, store)
await suite(async ({ create, dir, logs }) => {
  const assets = join(dir, 'site/engine')
  const expected = Object.fromEntries(
    readdirSync(assets)
      .filter((f) => f.endsWith('.wasm'))
      .map((f) => [
        '/engine/' + f.split('-')[0] + '.wasm',
        createHash('sha256')
          .update(readFileSync(join(assets, f)))
          .digest('base64'),
      ]),
  )
  const room = await create('seoyun', 'room')
  const vote = await create('seoyun', 'vote')
  await until(async () => Object.keys(await contents(room)).length === 4, 'four slots')
  assert.deepEqual(await contents(room), expected)
  assert.deepEqual(await room.evaluate(() => caches.keys()), [store])
  const expectedSources = { market: 'slot', pulse: 'slot', social: 'slot' }
  const mark = logs().length
  const other = await create('seoyun', 'room')
  assert.deepEqual(await moduleSources(other), expectedSources)
  assert.equal(
    logs()
      .slice(mark)
      .filter((x) => x.path.endsWith('.wasm')).length,
    0,
  )
  const actor = (p) => p.evaluate(() => document.body.dataset.engine)
  assert.notEqual(await actor(other), await actor(room))
  await other.close()
  // Different but well-formed Wasm must also be rejected before compilation.
  await room.evaluate(async (name) => {
    const c = await caches.open(name)
    await c.put('/engine/market.wasm', await c.match('/engine/social.wasm'))
    await c.put('/engine/pulse.wasm', new Response('invalid'))
  }, store)
  const probe = await create('seoyun', 'room')
  const rejected = await moduleSources(probe)
  assert.deepEqual(rejected, { market: 'fetch', pulse: 'fetch', social: 'slot' })
  await until(async () => {
    const c = await contents(room)
    return Object.keys(expected).every((k) => c[k] === expected[k])
  }, 'restore slot')
  assert.deepEqual(await contents(probe), expected)
  await probe.close()
  const restored = await create('seoyun', 'room')
  assert.deepEqual(await moduleSources(restored), expectedSources)
  await room.evaluate((name) => caches.delete(name), store)
  const fresh = await create('seoyun', 'shop')
  assert.deepEqual(await moduleSources(fresh), { market: 'fetch' })
  await until(
    async () => (await contents(fresh))['/engine/market.wasm'] === expected['/engine/market.wasm'],
    'fresh slot',
  )
  assert.deepEqual(Object.keys(await contents(fresh)), ['/engine/market.wasm'])
  await vote.close()
  return { keys: Object.keys(expected), otherTabDownloads: 0, rejected, recovered: true, eviction: true }
})
