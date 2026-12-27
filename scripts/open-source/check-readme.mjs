// Exercise the optional Folio guides after npm run pack:client. The installed CLI has its own checks.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { amount, browserTest, click } from '../../tests/client/support.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const native = (...args) => JSON.parse(execFileSync(join(root, 'kkwari'), args, { cwd: root }))
const quick = execFileSync(process.execPath, ['examples/quickstart/verify.mjs'], { cwd: root, encoding: 'utf8' })
assert.equal(quick.match(/^PASS\b/gm)?.length, 5)
const quote = native('local', 'edition', 'run', 'edition.quote', '{"copies":101,"inks":2}')
assert.deepEqual(quote.quote, { copies: 101, inks: 2, sheets: 61, impressions: 122, totalKrw: 15760 })
assert.equal(native('ui', 'shop', 'totalKrw').fields[0].unit, 'KRW')
assert.equal(native('check', 'market', '--brief').ok, true)

// The full demo runs a live room, while the kit replaces that route with a single view.
await browserTest('chromium', async ({ create, db }) => {
  const room = await create('seoyun', 'room')
  const store = await create('seoyun', 'shop')
  await Promise.all([room, store].map((page) => amount(page, 0)))
  await click(room, '장바구니에 담기')
  await Promise.all([room, store].map((page) => amount(page, 31000)))
  await click(store, '블루 가든 한 장 더하기')
  await Promise.all([room, store].map((page) => amount(page, 56000)))
  assert.equal(db().Orders?.length ?? 0, 0)
})

const archive = join(root, 'dist', 'kkwari-client-' + process.platform + '-' + process.arch + '.tar.gz')
const folder = mkdtempSync(join(root, 'dist', '.readme-'))
try {
  execFileSync('tar', ['-xzf', archive, '-C', folder])
  const assets = join(folder, 'kkwari')
  const snippet = (file) => readFileSync(join(root, file), 'utf8').match(/```js\n([\s\S]+?)\n```/)[1]
  const code = snippet('docs/kkwari/folio.md')
  assert.equal(code, snippet('docs/kkwari/folio.ko.md'))
  writeFileSync(join(assets, 'site/assets/order.mjs'), code)
  execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '-p', assets], { stdio: 'inherit' })
  const custom = { key: 'room', ready: (p) => p.locator('output').filter({ hasText: /^(0|31,000)$/ }).waitFor() }
  await browserTest('chromium', async ({ create, context, db, logs }) => {
    const errors = []
    context.on('weberror', (event) => errors.push(event.error().message))
    const room = await create('seoyun', 'room')
    const original = room.url()
    const [store] = await Promise.all([
      context.waitForEvent('page'),
      room.getByRole('link', { name: '스토어 열기' }).click(),
    ])
    await store.waitForURL(new URL('/shop', original).href)
    assert.equal(room.url(), original)
    const shows = (page, text) => page.getByRole('status', { name: '장바구니 합계 (KRW)' })
      .filter({ hasText: text }).waitFor()
    await shows(room, /^0$/)
    await click(store, '블루 가든 담기')
    await shows(room, /^31,000$/)

    // The same read-only example in a second document must forget the old
    // amount if the server revokes access, independently of the first tab.
    const revoked = await create('seoyun', 'room')
    await shows(revoked, /^31,000$/)
    await revoked.route('**/v1/store', (route) => route.continue({
      headers: { ...route.request().headers(), authorization: 'invalid-demo-header' },
    }), { times: 1 })
    await Promise.all([
      revoked.waitForResponse((r) => r.url().endsWith('/v1/store') && r.status() === 401),
      click(store, '블루 가든 한 장 더하기'),
    ])
    await Promise.all([shows(room, /^56,000$/), shows(revoked, /^—$/), amount(store, 56000)])
    assert.deepEqual(errors, [])
    assert.equal(store.workers().length, 1)
    assert.deepEqual(db().Carts.seoyun.Items, { blue: 2 })
    assert.equal(db().Orders?.length ?? 0, 0)
    assert.deepEqual(logs().filter((r) => r.kind !== 'GET').map((r) => [r.kind, r.path]),
      [['PUT', '/v1/cart'], ['PUT', '/v1/cart']])
  }, { assets, custom, faults: ['history'] })
} finally {
  rmSync(folder, { recursive: true, force: true })
}
console.log('Folio guide examples passed · native quote · live room · typed kit · new tab · two cart updates, no orders · 401 clears total')
