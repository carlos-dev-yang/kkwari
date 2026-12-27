// Change only the document-to-Worker handshake, not Go, Wasm or the
// application's recovery path. Restore the deployment and retry from the UI.
import assert from 'node:assert/strict'
import { amount, button, suite, until } from './support.mjs'
const custom = {
  key: 'shop',
  async ready(page) {
    await page.locator('.rt-closed').waitFor()
    await until(() => page.workers().length === 0, 'mismatched Worker was terminated')
    assert.match(await page.locator('h1').innerText(), /버전/)
    assert.equal(await page.locator('#app,[data-actor],[data-total]').count(), 0)
    assert.ok(await button(page, '다시 연결').isEnabled())
  },
}

await suite(async ({ create, context, db, logs }) => {
  await context.addInitScript(() => {
    const mode = new URL(location.href).searchParams.get('age')
    if (!mode || sessionStorage.getItem(mode)) return
    sessionStorage.setItem(mode, 'tested')
    globalThis.Worker = class extends Worker {
      constructor(...args) {
        super(...args)
        if (mode === 'reply') this.addEventListener('message', ({ data }) => {
          if (data.type === 'ready') delete data.release
        })
      }
      postMessage(data, ports) {
        if (mode === 'missing') delete data.release
        if (mode === 'different') data.release = 'relay-worker/' + 'a'.repeat(64)
        super.postMessage(data, ports)
      }
    }
  })
  const observations = {}
  for (const mode of ['missing', 'different', 'reply']) {
    const start = logs().length
    const p = await create('seoyun', 'shop?age=' + mode)
    const requests = logs().slice(start).filter(({ path }) => path.startsWith('/v1/'))
    assert.deepEqual(requests.map((v) => v.path), mode === 'reply' ? ['/v1/session'] : [])
    assert.ok(requests.every((v) => v.kind === 'GET'))
    observations[mode] = requests.length
    await button(p, '다시 연결').click()
    await amount(p, 0)
    assert.equal(p.workers().length, 1)
    await p.close()
  }
  assert.equal(db().Orders?.length ?? 0, 0)
  return { observations, retries: Object.keys(observations).length }
}, { custom, documentLoads: 2 })
