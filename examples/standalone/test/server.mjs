// Independent expectations for the local HTTP service. No build or npm install.
import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { serve } from '../server.mjs'

test('only explicit public assets and a same-origin stock read', async t => {
  const server = await serve()
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + server.address().port
  const get = path => fetch(base + path)
  for (const [path, type] of [['/', 'text/html'], ['/app.mjs', 'text/javascript'], ['/style.css', 'text/css']]) {
    const response = await get(path)
    assert.equal(response.status, 200, path)
    assert.ok(response.headers.get('content-type').startsWith(type), path)
  }
  for (const path of ['/server.mjs', '/package.json', '/test/server.mjs', '/node_modules/kkwari/package.json',
    '/engine/Cargo.toml', '/.env', '/dist/kkwari/..%2f..%2fserver.mjs', '/%2e%2e/server.mjs', '/dist/kkwari/',
    '/dist/kkwari/.kkwari-build', '/dist/kkwari/index.d.mts', '/dist/kkwari/private/notes.mjs']) {
    assert.equal((await get(path)).status, 404, path)
  }
  const post = (body, origin = base) => fetch(base + '/api/effect', {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, body,
  })
  const read = itemId => post(JSON.stringify({ action: 'stock.read', input: { itemId } }))
  assert.equal((await get('/api/effect')).status, 405)
  assert.equal((await fetch(base + '/api/effect', { method: 'POST', headers: { origin: base }, body: 'x' })).status, 415)
  assert.equal((await post('{}', 'null')).status, 403)
  assert.equal((await post('{')).status, 400)
  assert.equal((await post('x'.repeat(2048))).status, 413)
  assert.equal((await post('{"action":"stock.write","input":{"itemId":"ink"}}')).status, 400)
  assert.equal((await post('{"action":"stock.read","input":{"itemId":"ink","grant":"all"}}')).status, 400)
  assert.equal((await read(['ink'])).status, 400)
  assert.equal((await read('constructor')).status, 400)
  assert.deepEqual(await (await read('ink')).json(), {
    kind: 'fact', api: 1, data: { itemId: 'ink', available: 42 },
  })
  assert.equal((await read('tape')).status, 503)
  assert.deepEqual(await (await read('tape')).json(), {
    kind: 'fact', api: 1, data: { itemId: 'tape', available: 8 },
  })
  assert.equal((await (await read('box')).json()).data.itemId, 'ink')
  assert.equal((await read('private')).status, 401)
})

test('private files and links inside the build cannot expose application source', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'print-bench-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const name of ['server.mjs', 'index.html', 'app.mjs', 'style.css'])
    copyFileSync(new URL('../' + name, import.meta.url), join(dir, name))
  const build = join(dir, 'dist/kkwari')
  mkdirSync(join(build, 'private'), { recursive: true })
  writeFileSync(join(build, 'private/notes.mjs'), 'private')
  symlinkSync(join(dir, 'server.mjs'), join(build, 'linked.mjs'))
  const local = await import(pathToFileURL(join(dir, 'server.mjs')))
  const server = await local.serve()
  t.after(() => server.close())
  const base = 'http://127.0.0.1:' + server.address().port
  for (const path of ['/dist/kkwari/linked.mjs', '/dist/kkwari/private/notes.mjs'])
    assert.equal((await fetch(base + path)).status, 404, path)
})
