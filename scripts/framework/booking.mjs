// Test the documented copy and install route outside the checkout.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { launch } from '../browser.mjs'
import { archiveName } from './release.mjs'

const repo = resolve(import.meta.dirname, '../..')
const tar = resolve(process.argv[2] ?? join(repo, 'dist/framework', archiveName))
const source = join(repo, 'examples/booking')
const app = mkdtempSync(join(tmpdir(), 'kkwari seats '))
const dist = join(app, 'dist')
const run = (cmd, ...args) => execFileSync(cmd, args, { cwd: app, timeout: 240000 })
const cli = (...args) => assert.equal(JSON.parse(run('./node_modules/.bin/kkwari', ...args)).ok, true)
let browser, server
try {
  writeFileSync(join(app, 'package.json'), '{"name":"booking","private":true}')
  run('npm', 'install', '--save-dev', '--offline', '--ignore-scripts', '--no-fund', '--no-audit', tar)
  cli('init')
  cpSync(join(source, 'seats'), join(app, 'engine/features/seats'), { recursive: true })
  cli('context', 'seats', '--case', 'confirm', '--view')
  cli('check', 'seats', '--case', 'confirm', '--brief')
  cli('build', '--brief')
  for (const file of ['index.html', 'app.mjs']) cpSync(join(source, file), join(dist, file))

  const mime = { '.html': 'text/html', '.mjs': 'text/javascript', '.wasm': 'application/wasm' }
  const files = new Map()
  for (const file of readdirSync(dist, { recursive: true })) {
    const type = mime[extname(file)]
    if (type) files.set('/' + file, { type, data: readFileSync(join(dist, file)) })
  }
  server = createServer((req, res) => {
    const file = files.get(req.url)
    if (!file) return res.writeHead(404).end()
    res.writeHead(200, { 'Content-Type': file.type }).end(file.data)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')

  browser = await launch('chromium')
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const origin = 'http://127.0.0.1:' + server.address().port
  const requests = []
  page.context().on('request', req => {
    const url = new URL(req.url())
    if (url.protocol === 'blob:' || url.protocol === 'data:') return
    if (req.method() !== 'GET' || url.origin !== origin || url.search || !files.has(url.pathname))
      errors.push('Unexpected request outside static files: ' + req.method() + ' ' + url.pathname)
    requests.push(url.pathname)
  })
  page.on('websocket', () => errors.push('Unexpected WebSocket'))
  await page.goto(origin + '/index.html')
  const outputs = page.locator('output')
  const [request, desk] = await page.locator('section').all()
  const click = (name, panel = page) => panel.getByRole('button', { name, exact: true }).click()
  const both = async value => {
    await outputs.last().filter({ hasText: value }).waitFor()
    assert.deepEqual(await outputs.allTextContents(), [value, value])
  }
  const late = async () => {
    await click('Deliver held approval')
    await page.getByText('seats.confirm rejected · STALE_VIEW').waitFor()
  }
  await both('No request')
  const initial = requests.length
  await page.context().setOffline(true)
  await page.getByLabel('Seats').fill('3')
  await click('Review')
  await both('3 under review')
  await click('Hold approval')
  await page.getByLabel('Seats').fill('2')
  await click('Review')
  await both('2 under review')
  await late() // New revision, same panel.
  await click('Hold approval')
  await click('Close', request)
  await late() // Same revision, closed panel.
  assert.equal(await outputs.last().textContent(), '2 under review')
  await click('Confirm')
  await page.getByText('2 confirmed').waitFor()
  await click('Close', desk)
  await click('Reopen', request)
  await click('Reopen', desk)
  await both('2 confirmed')
  assert.equal(await page.locator('#confirm').isDisabled(), true)
  assert.equal(requests.length, initial, 'no network during review, approval or panel changes')
  await page.context().setOffline(false)
  await page.reload()
  await both('No request')
  assert.equal(await page.locator('#confirm').isDisabled(), true)
  assert.equal(await page.locator('#review').isEnabled(), true)
  assert.deepEqual(errors, [])
  console.log('PASS  meeting seats · offline approval · both panels show 2 confirmed · reload clears the session')
} finally {
  await browser?.close()
  server?.close()
  rmSync(app, { recursive: true, force: true })
}
