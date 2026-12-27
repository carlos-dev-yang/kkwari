// Run the same small JS consumer against the shipped SDK and declarations.
// Only the temporary archive extraction is editable here.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { root } from '../../node/paths.mjs'
import { amount, button, click, dialog, suite } from './support.mjs'

const dir = mkdtempSync(join(tmpdir(), 'kkwari-query-'))
const assets = join(dir, 'kkwari')
const file = join(assets, 'site/assets/order.mjs')
const archive = join(dir, 'kit.tar.gz')
const check = () => execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '-p', '.'],
  { cwd: assets, encoding: 'utf8', stdio: 'pipe' })
const sample = readFileSync(new URL('query-screen.mjs', import.meta.url), 'utf8')
  .replaceAll('../../client/sdk.mjs', './kkwari.js') + `
import { startKkwari, readers } from './kkwari.js'
const app = await startKkwari(location.search === '?shop' ? 'shop' : 'room')
const { shop } = readers(app.controller)
if (shop.query !== app.controller.query) throw Error('unexpected query owner')
const output = document.createElement('output')
const load = document.createElement('button')
load.textContent = '주문 이력 조회'
load.onclick = () => showOrders(shop.query, new AbortController().signal, (lines, remaining) => {
  output.textContent = [remaining, ...lines].join(' / ')
})
document.querySelector('main')?.replaceChildren(load, output)
`

function diagnostics() {
  const good = sample + 'const page = await app.controller.query.orderHistory()\n'
  const bad = [
    'page.rangeId', 'page.cursor', 'page.entries[0]?.canCancel', 'page.remaining = 1',
    'shop.query.read()', 'shop.view.getSnapshot()?.mutate.history',
    'shop.query.orderHistory({cursor: 1})', 'shop.query.orderHistory({cursor: page.nextCursor})',
    'void (await startKkwari("wall")).controller.query',
  ]
  const start = performance.now()
  writeFileSync(file, good + bad.join('\n'))
  assert.throws(check, (error) => {
    const lines = [...error.stdout.matchAll(/order\.mjs\((\d+),\d+\): error TS/g)].map((m) => Number(m[1]))
    assert.deepEqual(lines, bad.map((_, i) => good.split('\n').length + i), error.stdout)
    return true
  })
  const diagnosticMs = Math.round(performance.now() - start)
  writeFileSync(file, sample)
  check()
  return { rejected: bad.length, diagnosticMs }
}

async function orders({ create, logs, db }) {
  const source = await create('seoyun', 'shop')
  await click(source, '블루 가든 담기')
  await amount(source, 31000)
  await click(source, '주문하기')
  await click(dialog(source, '주문 확인'), '주문 확정')
  await dialog(source, '내 주문').waitFor()
  const saved = db().Orders
  assert.deepEqual(saved.map((o) => [o.Account, o.Stage, o.Amount]), [['seoyun', 'ordered', 31000]])
  const expected = '1 / ' + saved[0].Number + ' · 주문 접수'
  const shop = await create('seoyun', 'room?shop')
  const room = await create('seoyun', 'room')
  const other = await create('daon', 'room?shop')
  const reads = () => logs().filter((row) => row.kind === 'GET' && row.path === '/v1/orders').length
  assert.equal(reads(), 0)
  for (const page of [shop, room, other]) {
    await click(page, '주문 이력 조회')
    await page.getByText(page === other ? '0' : expected, { exact: true }).waitFor()
  }
  assert.equal(reads(), 3)
  assert.deepEqual(db().Orders, saved)
  return { reads: reads(), saved: saved.length }
}

try {
  execFileSync(process.execPath, ['scripts/client/kit.mjs', archive], { cwd: root })
  execFileSync('tar', ['-xzf', archive, '-C', dir])
  const types = diagnostics()
  await suite(async (app) => ({ ...types, ...await orders(app) }), {
    assets, custom: { key: 'room', ready: (page) => button(page, '주문 이력 조회').waitFor() },
  })
} finally {
  rmSync(dir, { recursive: true, force: true })
}
