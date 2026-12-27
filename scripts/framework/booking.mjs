// Test the documented copy and install route outside the checkout.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { launch } from '../browser.mjs'
import { archiveName } from './release.mjs'
import { checkHeadless } from './booking-headless.mjs'

const repo = resolve(import.meta.dirname, '../..')
const tar = resolve(process.argv[2] ?? join(repo, 'dist/framework', archiveName))
const source = join(repo, 'examples/booking')
const app = mkdtempSync(join(tmpdir(), 'kkwari seats '))
const dist = join(app, 'dist')
const run = (cmd, ...args) => execFileSync(cmd, args, { cwd: app, timeout: 240000 })
const cli = (...args) => assert.equal(JSON.parse(run('./node_modules/.bin/kkwari', ...args)).ok, true)
let browser, server

const start = { step: 'start', row: null, actions: ['seats.review'] }
const review = n => ({
  step: 'review', requested: n, row: { seatCount: n, confirmed: false },
  actions: ['seats.review', 'seats.confirm'],
})

function agent(...args) {
  const child = spawnSync(process.execPath, ['agent.mjs', ...args], { cwd: app, encoding: 'utf8', timeout: 60000 })
  if (child.error) throw child.error
  assert.equal(child.stderr, '')
  const steps = child.stdout.trim().split('\n').map(line => JSON.parse(line))
  return { steps, status: child.status }
}

function agentRefuses(limit) {
  const stopped = {
    step: 'stopped', requested: limit + 1, error: 'UNAVAILABLE', actions: ['seats.review'],
    row: {
      seatCount: limit, confirmed: false, capacity: limit, requested: limit + 1,
      reason: 'CAPACITY_EXCEEDED', retryable: false,
    },
  }
  const expected = { steps: [start, review(limit), stopped], status: 1 }
  assert.deepEqual(agent('--confirm', String(limit), String(limit + 1)), expected)
  // The first denial must stop even a sequence that supplies another quantity.
  assert.deepEqual(agent('--confirm', String(limit), String(limit + 1), '1'), expected)
}

async function checkAgent() {
  const done = { step: 'confirm', row: { seatCount: 2, confirmed: true }, actions: [] }
  assert.deepEqual(agent('2'), { steps: [start, review(2)], status: 0 })
  assert.deepEqual(agent('--confirm', '2'), { steps: [start, review(2), done], status: 0 })
  agentRefuses(4)
  for (const requested of [0, 9]) {
    const stopped = {
      step: 'stopped', requested, row: review(2).row, actions: ['seats.review'], error: 'OUT_OF_RANGE',
    }
    assert.deepEqual(agent('--confirm', '2', String(requested)), {
      steps: [start, review(2), stopped], status: 1,
    })
  }
  for (const value of ['1.0000000000000001', '1e0', '01']) {
    const child = spawnSync(process.execPath, ['agent.mjs', '--confirm', value], { cwd: app, encoding: 'utf8' })
    assert.equal(child.status, 1)
    assert.equal(child.stdout, '')
    assert.match(child.stderr, /Usage:/)
  }

  // Exercise the underlying offer as well as the example client's additional intent check.
  const { withSeats } = await import(pathToFileURL(join(app, 'mcp.mjs')))
  const { matchesReview } = await import(pathToFileURL(join(app, 'approval.mjs')))
  await withSeats(async ({ get, send }) => {
    const first = await send(await get(), 'seats.review', { quantity: 2 })
    const second = await send(first, 'seats.review', { quantity: 2 })
    assert.equal(matchesReview(2, first, second), false)
    assert.equal(matchesReview(3, second, second), false)
    assert.equal(matchesReview(2, second, second), true)
    assert.deepEqual(await send(first, 'seats.confirm'), { error: { code: 'STALE_VIEW' } })
    assert.deepEqual(await get(), second)
  })
}

function lowerCapacity() {
  const dir = join(app, 'engine/features/seats')
  const path = join(dir, 'cases/capacity.json')
  const scenario = JSON.parse(readFileSync(path, 'utf8'))
  scenario.name = 'Four seats refused, three still under review'
  scenario.steps[0].input.quantity = 3
  scenario.steps[1].input.quantity = 4
  scenario.expect.seatCount = 3
  scenario.expect.capacity = 3
  scenario.expect.requested = 4
  writeFileSync(path, JSON.stringify(scenario))
  const { sources, one } = JSON.parse(run('./node_modules/.bin/kkwari', 'context', 'seats', '--case', 'capacity'))
  assert.equal(one, './node_modules/.bin/kkwari check seats --case capacity --json')
  assert.deepEqual(JSON.parse(sources['cases/capacity.json']), scenario)
  const focused = one.split(' ').slice(1)
  const before = spawnSync('./node_modules/.bin/kkwari', focused, { cwd: app, timeout: 60000 })
  assert.equal(before.status, 1)
  // The original policy still offers approval of four seats.
  const { error, repro } = JSON.parse(before.stdout)
  assert.equal(error.code, 'CASE_MISMATCH')
  assert.equal(error.path, '$.expect.actions[1]')
  assert.equal(error.actual, 'seats.confirm')
  assert.equal(repro, one)
  const rule = join(dir, 'mod.rs')
  const changed = sources['mod.rs'].replace('const CAPACITY: u32 = 4;', 'const CAPACITY: u32 = 3;')
  assert.notEqual(changed, sources['mod.rs'])
  writeFileSync(rule, changed)
  cli(...focused)
  cli('check', '--brief')
  cli('build', '--brief')
}

try {
  writeFileSync(join(app, 'package.json'), '{"name":"booking","private":true}')
  run('npm', 'install', '--save-dev', '--offline', '--ignore-scripts', '--no-fund', '--no-audit', tar)
  cli('init')
  cpSync(join(source, 'seats'), join(app, 'engine/features/seats'), { recursive: true })
  cli('context', 'seats', '--case', 'confirm')
  cli('check', 'seats', '--case', 'confirm', '--brief')
  cli('context', 'seats', '--case', 'capacity')
  cli('check', 'seats', '--case', 'capacity', '--brief')
  cli('build', '--brief')
  for (const file of ['agent.mjs', 'mcp.mjs', 'approval.mjs']) cpSync(join(source, file), join(app, file))
  await checkAgent()
  await checkHeadless(app, 4)
  for (const file of ['index.html', 'app.mjs', 'approval.mjs']) cpSync(join(source, file), join(dist, file))

  const mime = { '.html': 'text/html', '.mjs': 'text/javascript', '.wasm': 'application/wasm' }
  const files = new Map()
  for (const file of readdirSync(dist, { recursive: true })) {
    const type = mime[extname(file)]
    if (type) files.set('/' + file, { type, path: join(dist, file) })
  }
  server = createServer((req, res) => {
    const file = files.get(req.url)
    if (!file) return res.writeHead(404).end()
    res.writeHead(200, { 'Content-Type': file.type, 'Cache-Control': 'no-store' }).end(readFileSync(file.path))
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
  const click = name => page.getByRole('button', { name, exact: true }).click()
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
  const enter = async n => {
    await page.getByLabel('Seats').fill(String(n))
    await click('Review')
    await both(n + ' under review')
    await page.waitForFunction(() => !document.getElementById('confirm').disabled)
  }
  const rejected = async (value, reason) => {
    await page.getByLabel('Seats').fill(String(value))
    assert.equal(await page.locator('#confirm').isDisabled(), true, 'an edit invalidates approval')
    await click('Review')
    await page.getByRole('status').filter({ hasText: reason }).first().waitFor()
    for (const id of ['hold', 'confirm']) assert.equal(await page.locator('#' + id).isDisabled(), true)
  }
  await rejected(5, 'CAPACITY_EXCEEDED · 5 / 4')
  await both('No request')
  await enter(1)
  for (const value of ['1.0000000000000001', '1e0', '01']) {
    await rejected(value, 'INVALID_FORMAT')
    await both('1 under review')
  }
  for (const n of [0, 9]) {
    await enter(2)
    await click('Hold approval')
    await rejected(n, 'OUT_OF_RANGE')
    await late()
    await both('2 under review')
    await page.getByLabel('Seats').fill('2')
    assert.equal(await page.locator('#confirm').isDisabled(), true)
  }
  await enter(4)
  await click('Hold approval')
  await rejected(5, 'CAPACITY_EXCEEDED · 5 / 4')
  await both('4 under review')
  await late()
  await click('Close Desk')
  await click('Reopen Desk')
  await both('4 under review')
  await page.getByLabel('Seats').fill('4')
  for (const id of ['confirm', 'hold'])
    assert.equal(await page.locator('#' + id).isDisabled(), true, 'only a new review can restore approval')
  await enter(4)
  await click('Hold approval')
  await click('Review') // Same quantity, new revision.
  await page.waitForFunction(() => !document.getElementById('confirm').disabled)
  await late()
  await enter(3)
  await click('Hold approval')
  await enter(2)
  await late() // New revision, same panel.
  await click('Hold approval')
  await click('Close Request')
  await late() // Same revision, closed panel.
  assert.equal(await outputs.last().textContent(), '2 under review')
  await click('Confirm')
  await page.getByText('2 confirmed').waitFor()
  await click('Close Desk')
  await click('Reopen Request')
  await click('Reopen Desk')
  await both('2 confirmed')
  assert.equal(await page.locator('#confirm').isDisabled(), true)
  assert.equal(requests.length, initial, 'no network during review, approval or panel changes')
  await page.context().setOffline(false)
  await page.reload()
  await both('No request')
  assert.equal(await page.locator('#confirm').isDisabled(), true)
  assert.equal(await page.locator('#review').isEnabled(), true)

  // Change the policy once. Neither the web page nor the agent client changes.
  lowerCapacity()
  await checkHeadless(app, 3)
  agentRefuses(3)
  await page.reload()
  await both('No request')
  await enter(3)
  await rejected(4, 'CAPACITY_EXCEEDED · 4 / 3')
  await both('3 under review')
  assert.equal(await page.locator('#confirm').isDisabled(), true)
  await enter(3)
  await click('Confirm')
  await both('3 confirmed')
  assert.deepEqual(errors, [])
  console.log('PASS  meeting seats · browser and MCP · stale approval · rejected edit · shared limit lowered to 3')
} finally {
  await browser?.close()
  server?.close()
  rmSync(app, { recursive: true, force: true })
}
