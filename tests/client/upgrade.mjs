// Use a trusted previous build. This copies only the site and executable into
// fresh processes. No existing account data may enter the test.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { root } from '../../node/paths.mjs'
import { launch } from '../../scripts/browser.mjs'
import { shipped } from '../../scripts/client/fingerprint.mjs'
import { amount, click, dialog, names, site, until } from './support.mjs'

if (!process.argv[2]) throw Error('Pass the previous build directory containing folio and site/')
const previous = resolve(process.argv[2])
const candidate = join(root, 'dist/client')
const old = shipped(previous)
const current = shipped(candidate)
assert.notEqual(old.site, current.site, 'The comparison needs two distinct builds')
assert.ok(existsSync(join(previous, 'site/assets/relay.js')))
assert.ok(!existsSync(join(previous, 'site/assets/kkwari.js')))
assert.ok(existsSync(join(candidate, 'site/assets/kkwari.js')))
assert.ok(existsSync(join(candidate, 'site/assets/relay.js')))

async function cross(name) {
  const browser = await launch(name)
  const files = ['store.json', 'store.json.gallery']
  const data = new Map()
  const rounds = []
  const errors = []
  async function step(assets, actors, add) {
    const backend = await site({
      assets,
      prepare(dir) {
        for (const [file, bytes] of data) writeFileSync(join(dir, file), bytes, { flag: 'wx' })
      },
    })
    const context = await browser.newContext({ locale: 'ko-KR' })
    context.setDefaultTimeout(8000)
    context.on('weberror', (error) => errors.push(error.error().message))
    async function open(actor, page) {
      const tab = await context.newPage()
      await tab.goto(backend.origins[actor] + '/' + page)
      await until(() => tab.workers().length === 1, 'one Worker per document')
      return tab
    }
    const vote = (p) => p.locator('article[data-sku="blue"] button')
    try {
      for (const [i, actor] of actors.entries()) {
        const [shop, gallery] = await Promise.all([
          open(actor, 'shop'),
          open(actor, i ? 'vote?transport=sse' : 'vote'),
        ])
        await amount(shop, 0)
        const sum = i === 0 ? 31000 : 56000
        if (actor === add) {
          await click(shop, '블루 가든 담기')
          await amount(shop, 31000)
          if (i) {
            await click(shop, '블루 가든 한 장 더하기')
            await amount(shop, 56000)
          }
          await click(shop, '주문하기')
          await click(shop, '주문 확정')
          await vote(gallery).click()
        } else {
          await click(shop, '내 주문')
        }
        const receipt = dialog(shop, '내 주문')
        await receipt.getByText('주문 접수', { exact: true }).first().waitFor()
        await receipt
          .getByText(sum.toLocaleString('ko-KR') + '원', { exact: true })
          .first()
          .waitFor()
        await until(async () => (await vote(gallery).getAttribute('aria-pressed')) === 'true', 'stored vote')
      }
      const orders = backend.db().Orders.map(({ Account, Amount }) => [Account, Amount])
      const votes = backend.gallery().Votes
      assert.deepEqual(
        orders,
        actors.map((actor, i) => [actor, i ? 56000 : 31000]),
      )
      assert.deepEqual(votes, Object.fromEntries(actors.map((actor) => [actor, 'blue'])))
      const writes = backend
        .logs()
        .filter((r) => r.kind !== 'GET')
        .map((r) => [r.actor, r.kind, r.path])
      const expected = add
        ? [
            ...Array(actors.length).fill([add, 'PUT', '/v1/cart']),
            [add, 'POST', '/v1/orders'],
            add === 'seoyun' ? [add, 'WS', '/v1/gallery/socket'] : [add, 'POST', '/v1/gallery/command'],
          ]
        : []
      assert.deepEqual(writes, expected)
      rounds.push({ orders, votes, writes })
      await context.close()
      await backend.stop()
      for (const file of files) data.set(file, readFileSync(join(backend.dir, file)))
    } finally {
      await context.close()
      await backend.close()
    }
  }
  try {
    await step(previous, ['seoyun'], 'seoyun')
    await step(candidate, ['seoyun', 'daon'], 'daon')
    await step(previous, ['seoyun', 'daon'])
    assert.deepEqual(errors, [])
    return { name, version: browser.version(), rounds }
  } finally {
    await browser.close()
  }
}

const results = []
for (const name of names) results.push(await cross(name))
console.log(JSON.stringify({ ok: true, previous: old.site, candidate: current.site, results }, null, 2))
