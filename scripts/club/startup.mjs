// Optional Chromium measurement. Observe the unmodified app and its Worker.
// The clock starts on the authenticated navigation after the login form.
import assert from 'node:assert/strict'
import { statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { launch } from '../browser.mjs'
import { deployment } from './launch.mjs'

assert.equal(process.argv.length, 3, 'Usage: node scripts/club/startup.mjs <built Print Club directory>')
const app = resolve(process.argv[2])
const wasmBytes = statSync(join(app, 'dist/kkwari/engine.wasm')).size
const server = deployment(app)
const browser = await launch('chromium')

async function sample({ url, codes }) {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.name))
    await page.addInitScript(() => {
      // This document starts with an authenticated cookie. The login form
      // itself has no panels and cannot satisfy this condition.
      const observer = new MutationObserver(() => {
        if (
          document.querySelectorAll('section[data-sequence][data-connection="online"]').length !== 4 ||
          !document.querySelector('[data-testid="add-blue"]:enabled')
        )
          return
        performance.mark('club-ready')
        observer.disconnect()
      })
      observer.observe(document, { childList: true, attributes: true, subtree: true })
    })
    await page.goto(url)
    await page.getByTestId('login-name').selectOption('mina')
    await page.getByTestId('login-code').fill(codes.mina)
    await page.getByTestId('login-submit').click()
    await page.waitForFunction(() => performance.getEntriesByName('club-ready').length > 0)
    const readyMs = await page.evaluate(() => performance.getEntriesByName('club-ready')[0].startTime)
    assert.equal(page.workers().length, 1)
    const { wasm, sessions } = await page.workers()[0].evaluate(() => {
      const matches = (path) =>
        performance
          .getEntriesByType('resource')
          .filter((entry) => new URL(entry.name).pathname === path)
          .map(({ startTime, responseEnd, encodedBodySize }) => ({ startTime, responseEnd, encodedBodySize }))
      return { wasm: matches('/kkwari/engine.wasm'), sessions: matches('/api/session') }
    })
    assert.equal(wasm.length, 1)
    assert.equal(sessions.length, 1)
    assert.equal(wasm[0].encodedBodySize, wasmBytes)
    assert.deepEqual(errors, [])
    // The last interval includes byte verification, compilation, task setup,
    // and other imports. The measurement does not isolate WebAssembly.compile.
    const wasmFetchMs = wasm[0].responseEnd - wasm[0].startTime
    const untilSessionMs = sessions[0].startTime - wasm[0].responseEnd
    assert(readyMs > 0 && wasmFetchMs >= 0 && untilSessionMs >= 0)
    return [readyMs, wasmFetchMs, untilSessionMs].map((value) => Number(value.toFixed(2)))
  } finally {
    await context.close()
  }
}

try {
  const service = await server.start()
  const columns = ['readyMs', 'wasmFetchMs', 'untilSessionMs']
  const rows = []
  for (let i = 0; i < 7; i++) rows.push(await sample(service))
  const median = Object.fromEntries(
    columns.map((name, i) => [name, rows.map((row) => row[i]).sort((a, b) => a - b)[3]]),
  )
  console.log(JSON.stringify({ ok: true, chromium: browser.version(), wasmBytes, columns, rows, median }))
} finally {
  await browser.close()
  await server.close()
}
