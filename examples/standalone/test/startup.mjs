// Use a real build without one of Print bench's opening actions, e.g. meter alone.
// The checkout owns Playwright. Never edit the supplied build or the app.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { copyFileSync, cpSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'

if (process.argv.length !== 3) throw Error('Pass a dist/kkwari directory built without meter.add or stock.read')
const sdk = resolve(process.argv[2])
for (const name of ['index.mjs', 'binding.mjs', 'engine.wasm'])
  assert.ok(statSync(join(sdk, name), { throwIfNoEntry: false })?.isFile(), 'Pass a complete build including ' + name)
const browser = await chromium.launch()
after(() => browser.close())

for (const missing of [null, 'binding.mjs', 'engine.wasm']) {
  test(missing ? 'incomplete build without ' + missing : 'wrong features', async t => {
    const root = mkdtempSync(join(tmpdir(), 'print bench startup '))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    for (const name of ['index.html', 'style.css', 'app.mjs', 'server.mjs'])
      copyFileSync(new URL('../' + name, import.meta.url), join(root, name))
    cpSync(sdk, join(root, 'dist/kkwari'), {
      recursive: true, filter: path => !missing || path !== join(sdk, missing),
    })
    const { serve } = await import(pathToFileURL(join(root, 'server.mjs')))
    const server = await serve()
    t.after(() => server.close())
    const base = 'http://127.0.0.1:' + server.address().port
    const page = await browser.newPage({ viewport: { width: 320, height: 660 } })
    t.after(() => page.close())
    const errors = [], stopped = [], absent = []
    await page.context().route('**/*', route => {
      if (new URL(route.request().url()).origin === base) return route.continue()
      errors.push('Unexpected external request ' + route.request().url())
      return route.abort()
    })
    page.on('pageerror', e => errors.push(e.message))
    page.on('worker', worker => stopped.push(once(worker, 'close', { signal: AbortSignal.timeout(8000) })))
    server.on('request', (req, res) => {
      if (req.method !== 'GET') errors.push(req.method + ' ' + req.url)
      res.once('finish', () => {
        if (res.statusCode === 404) absent.push(req.url)
      })
    })
    await page.goto(base)
    assert.equal(page.url(), base + '/')
    assert.equal(await page.title(), 'Print bench')
    const alert = page.getByRole('alert')
    await alert.waitFor({ timeout: 5000 })
    const message = await alert.innerText()
    assert.match(message, missing ? /dist\/kkwari\// : /meter\.add.*stock\.read.*--api/)
    assert.doesNotMatch(message, /session ended/i)
    assert.equal(await page.locator('#opening, button, input, select').count(), 0)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.deepEqual(absent, missing ? ['/dist/kkwari/' + missing] : [])
    assert.deepEqual(errors, [])
    assert.equal(stopped.length, missing === 'binding.mjs' ? 0 : 1)
    await Promise.all(stopped)
  })
}
