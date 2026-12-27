import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { suite, click, button, input } from './support.mjs'

function withoutModule(dir) {
  const file = join(dir, 'site', 'files.json')
  const files = JSON.parse(readFileSync(file))
  const engine = files.find((x) => x.endsWith('.wasm') && x.includes('market-'))
  assert.ok(engine)
  // Remove only one module in this private deployment.
  rmSync(join(dir, 'site', engine))
  writeFileSync(file, JSON.stringify(files.filter((f) => f !== engine)))
}
await suite(
  async ({ name, context, origins, logs, create, db }) => {
    // Same request fails without client code, even though Go remains healthy.
    const p = await context.newPage()
    await p.goto(origins.seoyun + '/shop')
    await button(p, '다시 연결').waitFor()
    await p
      .getByText(/브라우저.*업무 모듈/)
      .first()
      .waitFor()
    assert.equal(await p.locator('.cart').count(), 0)
    assert.deepEqual(
      logs().filter((e) => e.path.startsWith('/v1/') && e.path !== '/v1/session'),
      [],
    )
    assert.ok(logs().some((e) => e.path.endsWith('.wasm')))
    await p.close()

    const restricted = await Promise.all(
      ['/facts/shop', '/view/shop', '/studio/send', '/v1/store', '/room', '/assets/../store.json'].map(
        async (path) => {
          const r = await fetch(origins.wall + path)
          return [path, r.status]
        },
      ),
    )
    assert.deepEqual(
      restricted.map((x) => x[1]),
      [404, 404, 404, 401, 404, 404],
    )

    const feed = await create('seoyun', 'feed')
    await input(feed, '게시글 내용').fill('접근 제한 이후 공개 금지')
    const before = db()
    await feed.route(
      '**/v1/posts',
      (r) => r.continue({ headers: { ...r.request().headers(), authorization: 'invalid-demo-header' } }),
      { times: 1 },
    )
    const refused = feed.waitForResponse((r) => r.url().endsWith('/v1/posts') && r.status() === 401)
    await click(feed, '게시하기')
    await refused
    await feed.getByText(/접근 권한이 바뀌었/).waitFor()
    assert.equal(await feed.locator('article').count(), 0)
    assert.equal(await button(feed, '게시하기').count(), 0)
    assert.equal(await input(feed, '게시글 내용').count(), 0)
    await wait(400)
    assert.deepEqual(db(), before)
    assert.equal(logs().filter((x) => x.path === '/v1/posts').length, 1)
    console.error(name, 'missing Wasm: no fallback; genuine 401: revoked')
    return { missingWasmNoFallback: true, deniedWrites: 1, remainingPrivateRows: 0, restricted }
  },
  {
    prepare: withoutModule,
    faults: ['denied', 'missing'],
    probeRoutes: ['/facts/shop', '/studio/send', '/view/shop'],
  },
)
