// Add a public stock reader to a copy of the trusted, isolated Print Club app.
// Only source files and the vendored package go into the new project.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { launch } from '../browser.mjs'
import { archiveName } from '../framework/release.mjs'
import { deployment } from './launch.mjs'

const source = process.argv[2]
assert(source && isAbsolute(source), 'Pass the absolute path to the installed Print Club application')
const names = (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')
for (const name of names) assert(['chromium', 'webkit', 'firefox'].includes(name), 'Unknown browser ' + name)
const modules = ['gallery', 'market', 'pulse', 'social', 'stock']
const app = mkdtempSync(join(tmpdir(), 'kkwari mixed '))
const path = (name) => join(app, name)

function assemble() {
  const { PATH, HOME, TMPDIR, CARGO_HOME, RUSTUP_HOME, CARGO_NET_OFFLINE, GOPATH, GOMODCACHE, GOPROXY } =
    process.env
  const env = {
    PATH,
    HOME,
    TMPDIR,
    CARGO_HOME,
    RUSTUP_HOME,
    CARGO_NET_OFFLINE,
    GOPATH,
    GOMODCACHE,
    GOPROXY,
    GOWORK: 'off',
    npm_config_cache: path('.npm'),
    npm_config_update_notifier: 'false',
  }
  const run = (cmd, args, cwd = app) =>
    execFileSync(cmd, args, {
      cwd,
      env,
      timeout: 240000,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
    })
  const cli = (...args) => JSON.parse(run('./node_modules/.bin/kkwari', args))
  const manifest = ['package.json', 'package-lock.json', 'setup.mjs', 'host.json']
  for (const file of [...manifest, 'vendor', 'web', 'workflows', 'tests', 'server'])
    cpSync(join(source, file), path(file), { recursive: true })
  const { packages } = JSON.parse(readFileSync(path('package-lock.json')))
  assert.deepEqual(Object.keys(packages).sort(), ['', 'node_modules/kkwari'])
  assert.equal(packages['node_modules/kkwari'].resolved, 'file:vendor/' + archiveName)
  run('npm', ['ci', '--offline', '--ignore-scripts', '--no-audit', '--no-fund'])
  run(process.execPath, ['setup.mjs'])
  cli('new', 'stock', '--api')
  cli('context', 'stock', '--case', 'read', '--view')
  const check = cli('check', 'stock', '--brief')
  assert.deepEqual([check.cases, check.runs, check.viewChecks], [2, 2, 1])
  const cases = globSync('engine/features/*/cases/*.json', { cwd: app }).length
  const build = cli('build', '--brief')
  assert.deepEqual(build.modules, modules)
  assert.deepEqual([build.cases, build.runs], [cases, cases * 2])
  cpSync(new URL('./mixed/types.mts', import.meta.url), path('types.mts'))
  const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc')
  const strict = ['--noEmit', '--strict', '--noUncheckedIndexedAccess']
  run(process.execPath, [tsc, ...strict, '--target', 'ES2022', '--module', 'NodeNext', 'types.mts'])
  // Wrap the sample server in the copy only. Neither the SDK nor its generated files are patched.
  cpSync(new URL('./mixed/stock.go', import.meta.url), path('server/stock.go'))
  const main = path('server/main.go')
  const code = readFileSync(main, 'utf8')
  assert.match(code, /Handler: app,/)
  writeFileSync(main, code.replace('Handler: app,', 'Handler: http.HandlerFunc(app.withStock),'))
  run('go', ['build', '-trimpath', '-o', '../club', '.'], path('server'))
  return { modules, stockCases: check.cases, combinedRuns: build.runs, types: true }
}

async function exercise(browser, { url, codes, ledger }) {
  const page = await browser.newPage()
  const workers = [],
    errors = []
  page.on('worker', (worker) => workers.push(new URL(worker.url()).pathname))
  page.on('pageerror', (error) => errors.push(error.message))
  const wrong = await fetch(url + '/public/stock', {
    method: 'POST',
    headers: { origin: 'null', 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'stock.read', input: { itemId: 'blue' } }),
  })
  assert.equal(wrong.status, 403)
  await wrong.body.cancel()
  const response = await page.goto(url)
  assert.equal(response.headers()['referrer-policy'], 'no-referrer')
  await page.locator('input[type=password]').waitFor({ timeout: 8000 })
  const opened = await page.evaluate(async (password) => {
    const login = await fetch('/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'mina', password }),
    })
    if (!login.ok) throw Error('login failed')
    const { startKkwari } = await import('/kkwari/index.mjs')
    const missing = await startKkwari({ lang: 'ko' }).then(
      () => 'accepted',
      (e) => [e.code, e.path],
    )
    const { controller } = await startKkwari({ lang: 'ko', endpoint: '/public/stock' })
    window.snapshot = controller.getSnapshot
    window.send = async (action, input = {}) => {
      const offer = snapshot()[action.split('.')[0]]?.actions.find((a) => a.action === action)
      if (!offer) throw Error('No offer for ' + action)
      const receipt = await controller.send(offer, input)
      if (receipt.code) throw Error(action + ' failed: ' + receipt.code)
      return receipt.rows[0]
    }
    return { missing, active: Object.keys(snapshot()).sort() }
  }, codes.mina)
  assert.deepEqual(opened, { missing: ['INVALID_INPUT', '$.endpoint'], active: modules })
  const stock = async (expected) => {
    const row = await page.evaluate(() => send('stock.read', { itemId: 'blue' }))
    assert.deepEqual(row, { itemId: 'blue', available: expected })
    assert.equal(ledger().Available.blue, expected)
    return row.available
  }
  const before = await stock(84)
  const forged = await page.evaluate(() =>
    send('market.adjust', { sku: 'blue', direction: 'add', actor: 'jun' }).then(
      () => 'accepted',
      (e) => [e.code, e.path],
    ),
  )
  assert.deepEqual(forged, ['UNKNOWN_FIELD', '$.input.actor'])
  assert.equal(Object.keys(ledger().Operations).length, 0)
  const order = await page.evaluate(async () => {
    const form = new FormData()
    form.set('sku', 'blue')
    form.set('direction', 'add')
    await send('market.adjust', form)
    await send('market.review')
    return send('market.order')
  })
  const saved = ledger().Orders
  assert.equal(saved.length, 1)
  const [{ Number: number, Account, Amount, Stage }] = saved
  assert.deepEqual(
    [Account, Amount, Stage, order.outcome, order.subject],
    ['mina', 31000, 'ordered', 'order', number],
  )
  const sold = await stock(83)
  await page.waitForFunction(
    () => snapshot().market?.actions.some((a) => a.action === 'market.cancel'),
    undefined,
    { timeout: 8000 },
  )
  await page.evaluate((orderNumber) => send('market.cancel', { orderNumber }), number)
  const restored = await stock(84)
  assert.deepEqual(
    ledger().Orders.map((o) => [o.Number, o.Stage]),
    [[number, 'cancelled']],
  )
  assert.deepEqual(await page.evaluate(() => Object.keys(snapshot()).sort()), modules)
  assert.deepEqual(workers, ['/kkwari/worker.mjs'])
  assert.deepEqual(errors, [])
  return { stock: [before, sold, restored], orderKrw: Amount, cancelled: true, workers: workers.length }
}

try {
  const build = assemble()
  const results = {}
  for (const name of names) {
    const server = deployment(app)
    let browser
    try {
      browser = await launch(name)
      results[name] = await exercise(browser, await server.start())
    } catch (error) {
      throw Error('Mixed application failed in ' + name, { cause: error })
    } finally {
      await Promise.all([browser?.close(), server.close()])
    }
  }
  console.log(JSON.stringify({ ok: true, ...build, results }))
} finally {
  rmSync(app, { recursive: true, force: true })
}
