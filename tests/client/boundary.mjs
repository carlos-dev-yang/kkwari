import assert from 'node:assert/strict'
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { suite, click, amount } from './support.mjs'

const probe = 'assets/renderer-probe.js'
function prepare(dir) {
  const file = join(dir, 'site', 'files.json')
  const manifest = JSON.parse(readFileSync(file))
  assert.ok(!manifest.includes(probe))
  copyFileSync(new URL('renderer-probe.js', import.meta.url), join(dir, 'site', probe))
  writeFileSync(file, JSON.stringify([...manifest, probe]))
}

await suite(
  async ({ create, db, logs, name }) => {
    const p = await create('seoyun', 'shop')
    const offset = logs().length
    await p.addScriptTag({ url: '/' + probe })
    const result = await p.evaluate(() => globalThis.rendererProbe())
    const records = () =>
      logs()
        .slice(offset)
        .filter((r) => r.path.startsWith('/v1/'))
        .map((r) => [r.kind, r.path])
    const unauthorized = records()
    console.error(name, result, unauthorized)
    for (const key of ['read', 'write', 'ws', 'sse', 'wasm']) assert.equal(result[key], 'blocked', key)
    assert.ok(result.denied.filter((d) => d === 'connect-src').length >= 4)
    assert.deepEqual(unauthorized, [])
    await click(p, '블루 가든 담기')
    await amount(p, 31000)
    assert.equal(db().Carts.seoyun.Items.blue, 1)
    assert.deepEqual(records(), [['PUT', '/v1/cart']])
    return { result, unauthorized, allowed: records() }
  },
  { prepare, faults: ['renderer'] },
)
