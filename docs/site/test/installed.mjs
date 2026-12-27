// Integration test for a trusted, locally produced private package. No registry fallback.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { document, examples, read } from './document.mjs'
import { serve } from './local.mjs'
import { localTools, rejectNonLocal } from './tools.mjs'

const [, , tarball] = process.argv
if (!tarball || process.argv.length > 3) throw Error('Usage: node docs/site/test/installed.mjs PACKAGE.tgz')
// Validate the actual package before creating a consumer or invoking its CLI.
const archive = readFileSync(tarball)
const manifest = JSON.parse(execFileSync('tar', ['-xOzf', '-', 'package/package.json'], {
  input: archive, encoding: 'utf8',
}))
assert.deepEqual([manifest.name, manifest.version, manifest.private], ['kkwari', '0.1.0', true],
  'Expected a locally built kkwari 0.1.0 package')
const guide = examples(document(read('guide.html')))
const reference = examples(document(read('reference.html')))
const design = examples(document(read('architecture.html')))
const install = 'npm install --save-dev ./kkwari-0.1.0.tgz'
const cli = './node_modules/.bin/kkwari '
const bin = verb => cli + verb
const lines = block => block.split('\n')
const target = 'wasm32-unknown-unknown'
const expected = [
  install, bin('init'), bin('new meter'), bin('context meter --case add'), bin('check meter --brief'),
  'rustup target add ' + target, bin('build'), bin('new stock --api'), bin('check stock --brief'), bin('build --brief'),
]
const commands = [guide.install, guide.create, guide.check, guide.build, reference.stock, reference.rebuild].flatMap(lines)
assert.deepEqual(commands, expected)
assert.equal(examples(document(read('index.html'))).install, install)
assert.equal(guide.serve, 'python3 -m http.server 4173 --bind 127.0.0.1 --directory dist')
assert.equal(reference.endpoint, "const app = await startKkwari({ endpoint: '/api/effect' })")
assert.deepEqual(JSON.parse(reference.request), { action: 'stock.read', input: { itemId: 'ink' } })
assert.deepEqual(JSON.parse(reference.response), { kind: 'fact', api: 1, data: { itemId: 'ink', available: 42 } })

const scratch = mkdtempSync(join(tmpdir(), 'kkwari site check '))
const cwd = join(scratch, 'first-counter')
const dist = join(cwd, 'dist')
const env = {
  ...process.env, npm_config_offline: 'true', npm_config_audit: 'false', npm_config_ignore_scripts: 'true',
  npm_config_fund: 'false', CARGO_NET_OFFLINE: 'true',
}
function run(command) {
  const [file, ...args] = command.split(' ')
  return execFileSync(file, args, { cwd, env, encoding: 'utf8', timeout: 240_000 })
}
function step(index) {
  const result = JSON.parse(run(commands[index]))
  assert.equal(result.ok, true, commands[index])
  return result
}
function files() {
  return readdirSync(dist, { recursive: true }).filter(s => /\.(?:mjs|wasm|html)$/.test(s))
}

async function exercise(browser, handlers, task) {
  const server = await serve(dist, files(), handlers)
  const page = await browser.newPage()
  const errors = []
  page.setDefaultTimeout(8000)
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('requestfailed', r => errors.push(r.url()))
  try {
    await task(page, server.url)
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
    server.close()
  }
}

// Keep the UI vocabulary out of the application protocol. A translated label
// can change without affecting action discovery, even in the middle of a session.
async function discover(browser) {
  const withProbe = guide.counter.replace('const add = meter?.actions.add',
    'window.actions = meter?.actions; window.offered = Object.keys(window.actions ?? {}).sort(); const add = meter?.actions.add')
  assert.notEqual(withProbe, guide.counter)
  writeFileSync(join(dist, 'index.html'), withProbe)
  await exercise(browser, {}, async (page, url) => {
    await page.goto(url + 'index.html')
    await page.waitForFunction(() => window.offered?.length)
    assert.deepEqual(await page.evaluate(() => window.offered), ['add'])
    await page.getByRole('button', { name: '+1' }).click()
    await page.waitForFunction(() => document.querySelector('output').value === '1')
    assert.deepEqual(await page.evaluate(() => window.offered), ['add', 'clear'])
    const reset = page.getByRole('button', { name: 'Reset', exact: true })
    await reset.evaluate(button => { button.textContent = 'Clear' })
    await page.getByRole('button', { name: 'Clear', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('output').value === '0')
    assert.deepEqual(await page.evaluate(() => window.offered), ['add', 'clear'])
    assert.deepEqual(lines(run('node bot.mjs').trim()), ['1', 'meter.add meter.clear'])
    assert.equal(await page.locator('output').textContent(), '0')
    await page.evaluate(async () => { await window.actions.add({ amount: 9999 }) })
    const add = page.getByRole('button', { name: '+1' })
    await add.click()
    await page.waitForFunction(() => document.querySelector('output').value === '10000')
    assert.deepEqual(await page.evaluate(() => window.offered), ['clear'])
    assert(await add.isDisabled())
    assert.equal(await add.evaluate(button => button.onclick), null)
    await page.locator('#reset').click()
    await page.waitForFunction(() => document.querySelector('output').value === '0')
    assert(await add.isEnabled())
    assert.deepEqual(await page.evaluate(() => window.offered), ['add', 'clear'])
    console.log('Worker · Reset → Clear changes no action · separate bot reaches 1 while the page stays at 0')
  })
}

async function counter(browser) {
  for (const language of ['en', 'ko']) {
    const path = language === 'en' ? 'guide.html' : 'ko/guide.html'
    writeFileSync(join(dist, 'index.html'), examples(document(read(path))).counter)
    await exercise(browser, {}, async (page, url) => {
      await page.goto(url + 'index.html')
      assert.equal(await page.locator('html').getAttribute('lang'), language)
      await page.waitForFunction(() => !document.querySelector('button').disabled)
      const output = page.locator('output')
      assert.equal(await output.textContent(), '—')
      const reset = page.locator('#reset')
      assert.equal(await reset.count(), 1)
      assert(await reset.isHidden())
      for (const expected of ['1', '2']) {
        await page.getByRole('button', { name: '+1' }).click()
        await page.waitForFunction(value => document.querySelector('output').value === value, expected)
        assert(await reset.isVisible())
      }
      await page.getByRole('button', { name: language === 'ko' ? '초기화' : 'Reset', exact: true }).click()
      await page.waitForFunction(() => document.querySelector('output').value === '0')
      assert(await reset.isVisible(), 'zero and a new empty counter offer different actions')
      assert.equal(page.workers().length, 1)
      await page.locator('#disconnect').click()
      assert.equal(await output.textContent(), '—')
      assert(await page.getByRole('button', { name: '+1' }).isDisabled())
      assert(await page.locator('#disconnect').isDisabled())
      assert.equal(await page.locator('button').first().evaluate(b => b.onclick), null)
      assert(await reset.isHidden())
      assert.equal(await reset.evaluate(b => b.onclick), null)
      console.log(language + ' · exact guide HTML · — → 1 → 2 → reset 0 → detached · one Worker')
    })
  }
}

function exampleWith(markup, script) {
  return guide.counter.replace('</output>', '</output>\n' + markup).replace('</script>', script + '\n</script>')
}

async function detachedScreen(browser) {
  // The design page deliberately holds a callable past disconnection. Observe a second view independently.
  const example = exampleWith('<output id="summary"></output>', reference.startup + '\nwindow.testApp = app')
  assert(example.includes('disconnect.onclick = () => screen.detach()'))
  writeFileSync(join(dist, 'index.html'), example.replace('disconnect.onclick = () => screen.detach()', design.probe))
  await exercise(browser, {}, async (page, url) => {
    await page.goto(url + 'index.html')
    await page.getByRole('button', { name: '+1' }).click()
    await page.waitForFunction(() => document.querySelector('#summary').value === '1')
    const rejected = page.waitForEvent('console', m => m.type() === 'log' && m.text() === 'STALE_VIEW')
    await page.locator('#disconnect').click()
    await rejected
    const both = () => page.locator('output').allTextContents()
    assert.deepEqual(await both(), ['—', '1'])
    const count = await page.evaluate(async () => {
      const meter = window.testApp.flows.meter
      let shared
      const stop = meter.watch(view => { shared = view.actions.add })
      stop()
      // Stopping a shared subscription alone does not expire its offered action.
      await shared({ amount: 1 })
      const next = meter.attach()
      let first
      next.watch(view => { first ??= view?.row?.meterCount })
      next.detach()
      return first
    })
    assert.equal(count, 2)
    assert.deepEqual(await both(), ['—', '2'])
    assert.equal(page.workers().length, 1)
    console.log('screen · saved action rejected, shared action still valid, new screen starts at 2')
  })
}

async function anonymousRead(browser) {
  const requests = []
  const path = join(dist, 'warehouse/available.json')
  mkdirSync(join(dist, 'warehouse'), { recursive: true })
  writeFileSync(path, reference.ink)
  const lookup = (req, res) => {
    requests.push([req.method, req.url, req.headers.cookie, req.headers.authorization, req.headers.referer])
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(readFileSync(path))
  }
  const html = exampleWith('<output id="stock"></output>', reference.lookup + '\nwindow.testApp = app')
  writeFileSync(join(dist, 'index.html'), html)
  await exercise(browser, { lookup }, async (page, url) => {
    await page.context().addCookies([{ name: 'session', value: 'should-stay-local', url }])
    await page.goto(url + 'index.html')
    await page.waitForFunction(() => document.querySelector('#stock').value === '42' && !!window.testApp)
    assert.equal(page.workers().length, 1)
    writeFileSync(path, '{"paper":{"id":"ink"}}')
    const invalid = await page.evaluate(async () => {
      const stock = window.testApp.flows.stock
      const receipt = await stock.getSnapshot().actions.read({ itemId: 'ink' })
      return receipt.code
    })
    assert.equal(invalid, 'INVALID_RESPONSE')
    assert.equal(await page.locator('#stock').textContent(), '—')
    const request = ['GET', '/warehouse/available.json?sku=ink', undefined, undefined, undefined]
    const logged = page.waitForEvent('console', m => m.type() === 'log' && m.text() === 'INVALID_RESPONSE')
    await page.reload()
    await logged
    assert.equal(await page.locator('#stock').textContent(), '—')
    assert.deepEqual(requests, [request, request, request])
    console.log('anonymous GET · sku=ink, no credentials or referrer · 42 → invalid reply → —')
  })
}

async function stock(browser) {
  const bodies = []
  const effect = (req, res) => {
    let body = ''
    req.on('data', chunk => { body += chunk })
    req.on('end', () => {
      bodies.push(body)
      const reply = bodies.length === 1 ? reference.response : '{"kind":"fact","api":1,"data":{}}'
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(reply)
    })
  }
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>API check</title>')
  await exercise(browser, { effect }, async (page, url) => {
    await page.goto(url + 'index.html')
    const state = await page.evaluate(async () => {
      const { startKkwari } = await import('./kkwari/index.mjs')
      const code = promise => promise.then(() => 'unexpected success', error => error.code)
      const missing = await code(startKkwari())
      const app = await startKkwari({ endpoint: '/api/effect' })
      const duplicate = await code(startKkwari({ endpoint: '/api/effect' }))
      const { controller } = app
      const offered = action => controller.getSnapshot()[action.split('.')[0]].actions.find(a => a.action === action)
      const submit = (action, input) => controller.send(offered(action), input)
      await submit('meter.add', { amount: 9999 })
      const refused = await code(submit('meter.add', { amount: 2 }))
      const preserved = controller.getSnapshot().meter.rows[0]?.meterCount
      await submit('meter.add', { amount: 1 })
      const actions = controller.getSnapshot().meter.actions.map(a => a.action)
      const total = controller.getSnapshot().meter.rows[0]?.meterCount
      await submit('stock.read', { itemId: 'ink' })
      const available = controller.getSnapshot().stock.rows[0]?.available
      const invalid = await submit('stock.read', { itemId: 'ink' })
      const cleared = controller.getSnapshot().stock.rows.length === 0
      await app.close()
      return { missing, duplicate, refused, preserved, total, actions, available, invalid: invalid.code, cleared }
    })
    assert.deepEqual(state, {
      missing: 'INVALID_INPUT', duplicate: 'DUPLICATE_OWNER', refused: 'INVALID_INPUT',
      preserved: 9999, total: 10000, actions: ['meter.clear'], available: 42, invalid: 'INVALID_RESPONSE', cleared: true,
    })
    assert.deepEqual(bodies.map(body => JSON.parse(body)), [JSON.parse(reference.request), JSON.parse(reference.request)])
    console.log('API · missing endpoint, duplicate owner, unchanged total, stock 42 and invalid reply cleared')
  })
}

let browser
try {
  mkdirSync(cwd)
  // A prepared target keeps this test local even when rustup has network access.
  assert(lines(run('rustup target list --installed')).includes(target), 'Install the Wasm target before this test')
  run('npm init -y')
  writeFileSync(join(cwd, 'kkwari-0.1.0.tgz'), archive)
  run(commands[0])
  assert.equal(run(bin('--version')).trim(), '0.1.0')
  step(1)
  assert.deepEqual(readdirSync(join(cwd, 'engine/features')), [])
  for (const file of ['Cargo.toml', 'Cargo.lock', 'build.rs']) assert(existsSync(join(cwd, 'engine', file)))
  step(2)
  assert.equal(step(3).module, 'meter')
  const check = step(4)
  assert.deepEqual([check.cases, check.runs, check.viewChecks], [2, 2, 1])
  // The documented bot must run verbatim, with a real native session and no web server.
  assert.equal(reference.bot, examples(document(read('ko/reference.html'))).bot)
  writeFileSync(join(cwd, 'bot.mjs'), reference.bot)
  assert.deepEqual(lines(run('node bot.mjs').trim()), ['1', 'meter.add meter.clear'])
  console.log('bot.mjs · the documented CLI script reads revision, adds 1 and discovers clear')
  await localTools(reference, { cwd, env })
  const fault = guide.counter.replace(design.repair, design.fault + '\n' + design.trace)
  assert.notEqual(fault, guide.counter)
  mkdirSync(dist, { recursive: true })
  writeFileSync(join(dist, 'index.html'), fault)
  const built = step(6)
  assert.equal(readFileSync(join(dist, 'index.html'), 'utf8'), fault)
  assert.deepEqual([built.cases, built.runs, built.viewChecks], [2, 4, 2])
  assert.equal(built.reports.find(r => r.name === 'add').final.meterCount, 9)
  assert.equal(built.reports.find(r => r.name === 'reject').final.meterCount, 10000)
  console.log('npm app · empty features, Rust files, 2 cases, native and Wasm build')
  browser = await chromium.launch()
  await exercise(browser, {}, async (page, url) => {
    await page.goto(url + 'index.html')
    const trace = page.waitForEvent('console', m => m.type() === 'log' && m.text() === '1 2')
    await page.getByRole('button', { name: '+1' }).click()
    await trace
    assert.equal(await page.locator('output').textContent(), '2')
    console.log('deliberate display error · build accepted, engine 1, HTML 2')
  })
  await discover(browser)
  await counter(browser)
  await detachedScreen(browser)
  step(7)
  rejectNonLocal({ cwd, env }, 'stock', 'HEADLESS_EXTERNAL')
  const host = join(cwd, 'engine/host.json')
  writeFileSync(host, JSON.stringify({
    version: 1, session: '/session', effects: '/effects', modules: { meter: { scope: 'review', grants: [] } },
  }))
  rejectNonLocal({ cwd, env }, 'meter', 'HEADLESS_HOSTED')
  rmSync(host)
  assert.equal(step(8).cases, 2)
  const unmapped = step(9)
  assert.deepEqual([unmapped.cases, unmapped.requiresEndpoint], [4, true])
  await stock(browser)
  writeFileSync(join(cwd, 'engine/reads.json'), reference.routes)
  assert.equal(step(8).cases, 2)
  const mapped = step(9)
  assert.deepEqual([mapped.cases, mapped.requiresEndpoint], [4, false])
  await anonymousRead(browser)
} finally {
  await browser?.close()
  rmSync(scratch, { recursive: true, force: true })
}
