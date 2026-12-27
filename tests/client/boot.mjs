import assert from 'node:assert/strict'
import { suite, shot, mobile, desktop } from './support.mjs'
import { cases } from './expect.mjs'
await suite(async ({ name, create, logs }) => {
  const starts = [],
    seen = new Set()
  for (const [key, ids] of Object.entries(cases)) {
    const offset = logs().length
    const actor = key === 'host' ? 'curator' : key === 'wall' ? 'wall' : 'seoyun'
    const p = await create(actor, key)
    const rows = logs().slice(offset)
    const wasm = rows
      .filter((x) => x.path.endsWith('.wasm'))
      .map((x) => x.path.split('/').pop().split('-')[0])
      .sort()
    // A reused module still has to execute inside this tab (support.mjs).
    // Static downloads can disappear once this origin has seen a module.
    assert.equal(new Set(wasm).size, wasm.length)
    assert.ok(wasm.every((id) => ids.includes(id)))
    for (const id of ids) {
      if (!seen.has(actor + '/' + id)) assert.ok(wasm.includes(id), 'missing first fetch ' + id)
      seen.add(actor + '/' + id)
    }
    assert.equal(rows.filter((x) => x.path === '/v1/session').length, 1)
    const apis = rows
      .filter((x) => x.path.startsWith('/v1/'))
      .map((x) => x.path)
      .sort()
    assert.deepEqual(
      apis,
      {
        room: ['/v1/changes/socket', '/v1/feed', '/v1/live/stream', '/v1/session', '/v1/store'],
        shop: ['/v1/changes/socket', '/v1/session', '/v1/store'],
        live: ['/v1/live/stream', '/v1/session'],
        feed: ['/v1/changes/socket', '/v1/feed', '/v1/session'],
        shared: ['/v1/gallery/socket', '/v1/session'],
        vote: ['/v1/gallery/socket', '/v1/session'],
        host: ['/v1/gallery/stream', '/v1/session'],
        wall: ['/v1/gallery/stream', '/v1/session'],
      }[key],
    )
    starts.push({ key, modules: ids, downloaded: wasm, apis })
    console.error(name, key, wasm.join(' '))
    if (name === 'chromium' && process.env.KKWARI_SCREENSHOTS) {
      for (const [label, size] of [
        ['desktop', desktop],
        ['mobile', mobile],
        ['small', { width: 320, height: 700 }],
      ]) {
        await p.setViewportSize(size)
        await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
        await shot(p, key + '-' + label)
      }
    }
    await p.close()
  }
  return { starts }
})
