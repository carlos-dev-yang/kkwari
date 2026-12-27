// Optional macOS cross-browser check. Each driver creates a disposable
// profile. Use the unmodified UI and one local Go process for both clients.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { start, logs } from '../../tests/client/platform/driver.mjs'
import { compileWebKit } from '../../tests/client/platform/compile.mjs'
import { deployment } from './launch.mjs'

assert.equal(process.platform, 'darwin')
assert.equal(process.argv.length, 3, 'Usage: node scripts/club/platform.mjs <built Print Club directory>')
const app = resolve(process.argv[2])
const dir = mkdtempSync(join(tmpdir(), 'club browsers '))
const server = deployment(app)
const browsers = []

async function act(page, id, text) {
  const deadline = performance.now() + 10000
  while (performance.now() < deadline) {
    const observed = await page.run(
      (key, expected) => {
        const el = document.querySelector('[data-testid="' + key + '"]')
        if (!el || !el.getClientRects().length) return false
        if (expected !== null) return el.textContent.includes(expected)
        if (el.disabled) return false
        el.click()
        return true
      },
      id,
      text ?? null,
    )
    if (observed) return
    await pause(35)
  }
  throw Error('Unavailable ' + id)
}

async function signIn(name, actor, service) {
  const browser = await start(name)
  browsers.push(browser)
  const { page } = browser
  await page.goto(service.url + '/')
  await act(page, 'login-submit', '입장')
  await page.run(
    (actor, password) => {
      document.querySelector('#person').value = actor
      document.querySelector('#code').value = password
    },
    actor,
    service.codes[actor],
  )
  await act(page, 'login-submit')
  // A navigation can destroy the old execution context during the first poll.
  const end = performance.now() + 12000
  while (performance.now() < end) {
    try {
      if (
        await page.run(
          () => document.querySelectorAll('section[data-sequence][data-connection="online"]').length === 4,
        )
      ) {
        await act(page, 'actor', actor)
        return page
      }
    } catch (error) {
      if (!/navigat|context|document|unload/i.test(error.message)) throw error
    }
    await pause(60)
  }
  throw Error('Login did not reach all four panels in ' + name)
}

try {
  process.env.KKWARI_WK_HELPER = compileWebKit(dir)
  const service = await server.start()
  const mina = await signIn('installed-firefox', 'mina', service)
  const jun = await signIn('system-wk', 'jun', service)
  await act(mina, 'add-blue')
  await act(mina, 'cart-total', '31,000')
  await act(mina, 'add-blue')
  await act(mina, 'cart-total', '56,000')
  await act(mina, 'review')
  await act(mina, 'order')
  await act(jun, 'pulse-revenue', '56,000')
  await act(jun, 'pulse-orders', '1건')
  await act(jun, 'cast-blue')
  await act(mina, 'votes-blue', '1표')
  await act(mina, 'cast-coast')
  await act(jun, 'votes-coast', '1표')
  const ledger = service.ledger()
  assert.deepEqual(
    ledger.Orders.map((o) => [o.Account, o.Amount, o.Stage]),
    [['mina', 56000, 'ordered']],
  )
  assert.equal(ledger.Available.blue, 82)
  assert.deepEqual(ledger.Gallery.Votes, { mina: 'coast', jun: 'blue' })
  const clients = browsers.map((browser) => ({
    name: browser.name,
    version: browser.version,
    messages: logs(browser).length,
  }))
  assert.deepEqual(
    clients.map((client) => client.messages),
    [0, 0],
  )
  console.log(
    JSON.stringify({
      ok: true,
      clients,
      orders: ledger.Orders.length,
      chartKrw: ledger.Orders[0].Amount,
      votes: ledger.Gallery.Votes,
      stock: ledger.Available.blue,
    }),
  )
} finally {
  try {
    await Promise.all([...browsers.map((browser) => browser.finish()), server.close()])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
