// Keep an actual page alive through many document replacements, or
// isolate page creation with an inert asset. No launch retry or masking.
import assert from 'node:assert/strict'
import { launch } from '../../scripts/browser.mjs'
import { fingerprint } from '../../scripts/client/fingerprint.mjs'
import { root } from '../../node/paths.mjs'
import { site } from './support.mjs'
import { finishNavigation } from './platform/finish-navigation.mjs'

const [name = 'chromium', mode = 'repeat', option, ...extra] = process.argv.slice(2)
assert.ok(['repeat', 'static', 'empty', 'tabs'].includes(mode))
assert.ok(!extra.length && (option === undefined || option === '--system-windows'))
const noWindowAnimation = process.platform === 'darwin' && name === 'webkit' && mode !== 'repeat' && !option
const product = fingerprint(root)
const app = await site()
const target = 90
const path = mode === 'static' ? '/layers.svg' : '/shop'
const url = mode === 'empty' ? 'data:text/html,<title>Empty</title>' : app.origins.seoyun + path
let browser,
  context,
  page,
  offset = 0,
  attempt = 0,
  requests = 0,
  workers = 0,
  stage
const states = new Set()
const result = { name, mode, target, product, noWindowAnimation, completed: 0 }
try {
  browser = await launch(name, { noWindowAnimation })
  result.version = browser.version()
  context = await browser.newContext({ locale: 'ko-KR' })
  context.on('request', () => requests++)
  for (attempt = 1; attempt <= target; attempt++) {
    stage = 'newPage'
    requests = workers = 0
    offset = app.logs().length
    if (!page || mode !== 'repeat') {
      page = await context.newPage()
      page.on('worker', () => workers++)
    }
    stage = 'goto'
    const options = { timeout: 8000, waitUntil: 'domcontentloaded' }
    if (mode === 'repeat' && attempt > 1) await page.reload(options)
    else await page.goto(url, options)
    stage = 'display'
    if (['tabs', 'repeat'].includes(mode)) {
      await page.locator('main[data-revision] [data-total]').first().waitFor({ timeout: 6000 })
      const [id, n] = await page.evaluate(() => [
        document.body.dataset.engine,
        performance.getEntriesByName('kkwari.instance.market').length,
      ])
      assert.ok(id && !states.has(id))
      states.add(id)
      assert.equal(workers, 1)
      assert.equal(n, 1)
      assert.equal(
        app
          .logs()
          .slice(offset)
          .filter((e) => e.path === '/v1/store').length,
        1,
      )
    } else {
      assert.equal(workers, 0)
      assert.equal(
        app
          .logs()
          .slice(offset)
          .some((x) => x.path.startsWith('/v1/')),
        false,
      )
    }
    stage = 'close'
    if (mode !== 'repeat') await page.close()
    result.completed++
    if (attempt % 15 === 0) console.error(name, mode, attempt)
  }
  assert.ok(app.logs().every((r) => r.kind === 'GET'))
  assert.deepEqual(fingerprint(root), product)
  result.ok = true
} catch (e) {
  Object.assign(result, {
    ok: false,
    stage,
    attempt,
    requests,
    workers,
    observed: app
      .logs()
      .slice(offset)
      .map((e) => e.path),
    blank: page?.url() === 'about:blank',
    reason: e.message.split('\n')[0],
    controlStatus: (await fetch(app.origins.seoyun + path, { signal: AbortSignal.timeout(3000) })).status,
  })
  process.exitCode = 1
} finally {
  result.engines = states.size
  await finishNavigation(result, browser, context, app)
}
