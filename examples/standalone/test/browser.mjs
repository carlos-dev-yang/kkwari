// Run from the framework checkout. The copied consumer needs no test packages.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'

const prebuilt = process.argv[3] === '--prebuilt'
if (process.argv.length !== (prebuilt ? 4 : 3)) throw Error('Pass the Print bench directory and optional --prebuilt')
const root = resolve(process.argv[2])
const read = file => JSON.parse(readFileSync(join(root, file)))
assert.ok(existsSync(join(root, 'dist/kkwari/index.mjs')), 'Run kkwari build in the copied app first')
assert.ok(existsSync(join(root, 'dist/kkwari/engine.wasm')))
assert.ok(read('package.json').devDependencies?.kkwari)
if (prebuilt) {
  assert.equal(existsSync(join(root, 'node_modules')), false)
  assert.equal(existsSync(join(root, '.kkwari')), false)
} else {
  assert.equal(read('node_modules/kkwari/package.json').version, '0.4.0')
}
const { serve } = await import(pathToFileURL(join(root, 'server.mjs')))
const server = await serve()
const base = 'http://127.0.0.1:' + server.address().port
const requests = [], errors = [], workers = []
server.on('request', req => {
  if (req.method !== 'POST') return
  let body = ''
  req.on('data', bytes => { body += bytes })
  req.on('end', () => requests.push([req.url, JSON.parse(body)]))
})
const effect = itemId => ['/api/effect', { action: 'stock.read', input: { itemId } }]
const release = Promise.withResolvers()
let browser
try {
  browser = await chromium.launch()
  const context = await browser.newContext({ viewport: { width: 1280, height: 850 }, serviceWorkers: 'block' })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => errors.push(error.message))
  page.on('worker', worker => workers.push(worker))
  page.on('console', line => {
    if (['error', 'warning'].includes(line.type()) && !/Failed to load resource.*(401|503)/.test(line.text()))
      errors.push(line.text())
  })
  await context.route('**/*', async route => {
    const request = route.request()
    if (new URL(request.url()).origin !== base) {
      errors.push('Unexpected external request ' + request.url())
      return route.abort()
    }
    // Hold the real request. Never supply a response or replace the Worker.
    if (request.method() === 'POST' && request.postDataJSON().input.itemId === 'paper') {
      await release.promise
    }
    await route.continue()
  })

  await page.goto(base)
  assert.equal(page.url(), base + '/')
  assert.match(await page.title(), /Print bench/)
  const button = name => page.getByRole('button', { name, exact: true })
  const amount = page.getByLabel('Sheets to add')
  const material = page.getByLabel('Material')
  const wait = (selector, value) => page.waitForFunction(([selector, value]) =>
    document.querySelector(selector)?.textContent === value, [selector, value])
  const total = value => wait('#total', String(value))
  const stock = async value => {
    await material.selectOption(value)
    await button('Check stock').click()
  }
  const fits = async () => assert.ok(await page.evaluate(() =>
    document.documentElement.scrollWidth <= innerWidth &&
    [...document.querySelectorAll('button,input,select,output,#unit')].every(el => {
      const box = el.getBoundingClientRect(), panel = el.closest('section').getBoundingClientRect()
      const text = el.id === 'unit'
      return box.left >= panel.left && box.right <= panel.right && (text
        ? el.clientHeight < parseFloat(getComputedStyle(el).fontSize) * 1.5
        : box.height >= 40)
    })), 'The text and touch targets should fit each section')
  // A new task has no row yet. Zero is the distinct result of Clear.
  await total('—')
  assert.ok(await button('Clear').isDisabled())
  await amount.fill('1.0000000000000001')
  await amount.press('Enter')
  await page.getByText(/INVALID_FORMAT/).waitFor()
  await total('—')
  await amount.fill('24')
  await amount.press('Enter')
  await total(24)
  const previous = await page.evaluateHandle(() => ({
    add: document.querySelector('#add'), amount: document.querySelector('#amount'), total: document.querySelector('#total'),
    pressAdd: document.querySelector('#add').onclick, pressClear: document.querySelector('#clear').onclick,
  }))
  await button('Slip').press('Space')
  await button('Add one sheet').waitFor()
  assert.ok(await previous.evaluate(({ add, amount, total }) =>
    !add.isConnected && add.disabled && !add.onclick && !amount.value && !total.textContent))
  // Switching screens alone must expire both actions, without a new meter revision.
  assert.deepEqual(await previous.evaluate(async ({ pressAdd, pressClear }) =>
    [await pressAdd(new Event('click')), await pressClear(new Event('click'))]), ['STALE_VIEW', 'STALE_VIEW'])
  await previous.dispose()
  await total(24)
  assert.equal(await page.locator('#meter-note').textContent(), '')
  await button('Add one sheet').press('Enter')
  await total(25)
  assert.equal(await page.evaluate(() => document.activeElement.id), 'one')
  await button('Counter').press('Enter')
  await total(25)
  await amount.fill('10000')
  await button('Add').click()
  await page.getByText(/INVALID_INPUT/).waitFor()
  await total(25)
  await button('Clear').click()
  await total(0)
  assert.deepEqual(requests, [])
  console.log('PASS  Detached Add and Clear return STALE_VIEW at 24. Rejection keeps 25. Zero HTTP effects.')

  await stock('ink')
  await wait('#available', '42 available')
  await wait('#item', 'ink')
  const paper = context.waitForEvent('request', { predicate: request =>
    request.method() === 'POST' && request.postDataJSON().input.itemId === 'paper', timeout: 5000 })
  await Promise.all([paper, stock('paper')])
  await page.getByText('Checking stock…', { exact: true }).waitFor()
  assert.ok(await button('Check stock').isDisabled())
  await page.keyboard.press('Enter')
  assert.equal(await page.locator('#available').textContent(), '')
  await amount.fill('6')
  await amount.press('Enter')
  await total(6)
  await button('Slip').click()
  // Switch in the same browser turn. The Worker reply can arrive only after teardown.
  await button('Add one sheet').evaluate(one => {
    one.addEventListener('click', () => document.getElementById('counter').click(), { once: true })
  })
  await button('Add one sheet').click()
  await button('Add').waitFor()
  await total(7)
  await button('Slip').click()
  await total(7)
  assert.deepEqual(requests, [effect('ink')])
  release.resolve()
  await wait('#available', '120 available')
  await wait('#item', 'paper')
  assert.deepEqual(requests, [effect('ink'), effect('paper')])
  assert.equal(workers.length, 1)
  console.log('PASS  One Worker. A submitted addition reaches 7 after switching views during a pending stock read.')

  await stock('box')
  await page.getByText(/INVALID_RESPONSE/).waitFor()
  assert.equal(await page.locator('#available').textContent(), '')
  await stock('tape')
  await page.getByText(/TRANSPORT/).waitFor()
  assert.equal(await page.locator('#item').textContent(), '')
  await total(7)
  assert.deepEqual(requests.slice(2), [effect('box'), effect('tape')])
  await button('Retry').waitFor()
  assert.equal(await page.evaluate(() => document.activeElement.id), 'check')
  await page.keyboard.press('Space')
  await wait('#available', '8 available')
  await wait('#item', 'tape')
  assert.deepEqual(requests.slice(2), [effect('box'), effect('tape'), effect('tape')])
  console.log('PASS  Wrong item refused. HTTP 503 needs an explicit retry. The meter stays at 7.')

  await page.setViewportSize({ width: 320, height: 660 })
  await fits()
  await button('Counter').press('Enter')
  await amount.fill('9993')
  await amount.press('Enter')
  await total(10000)
  await fits()
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
  await fits()
  await page.evaluate(() => { document.documentElement.style.removeProperty('font-size') })
  await amount.fill('431')
  await page.evaluate(() => {
    window.oldNodes = [...document.querySelectorAll('button,input,select,#total,#available,#item')]
  })
  await stock('private')
  await page.getByRole('alert').waitFor()
  assert.match(await page.getByRole('alert').innerText(), /Session ended/)
  assert.equal(await page.locator('button,input,select,#total,#available,#item').count(), 0)
  assert.ok(await page.evaluate(() => window.oldNodes.every(el =>
    el.matches('button,input,select') ? el.disabled && !el.onclick && !el.onchange && (!el.matches('input,select') || !el.value)
      : !el.textContent)))
  assert.deepEqual(requests.slice(5), [effect('private')])
  assert.equal(workers.length, 1)
  assert.equal(await page.evaluate(() =>
    performance.getEntriesByType('resource').filter(entry => entry.name.endsWith('/api/effect')).length), 0)
  assert.deepEqual(errors, [])
  console.log('PASS  320px layout and keyboard. HTTP 401 clears both views, inputs and actions.')

  await page.reload()
  await total('—')
  await amount.fill('3')
  await amount.press('Enter')
  await total(3)
  await stock('ink')
  await wait('#available', '42 available')
  await page.evaluate(() => {
    const controls = [...document.querySelectorAll('button,input,select')]
    const outputs = [...document.querySelectorAll('#total,#item,#available')]
    window.addEventListener('pagehide', () => {
      sessionStorage.setItem('clean', String(controls.every(el => el.disabled && !el.onclick) &&
        outputs.every(el => !el.textContent) && controls.filter(el => el.matches('input,select')).every(el => !el.value)))
    }, { once: true })
  })
  await page.reload()
  await total('—')
  assert.equal(await page.evaluate(() => sessionStorage.getItem('clean')), 'true')
  assert.deepEqual(requests.slice(6), [effect('ink')])
  assert.equal(workers.length, 3)
  assert.deepEqual(errors, [])
  console.log('PASS  Leaving the page clears retained DOM. Reload starts a new document without a stock request.')
} finally {
  release.resolve()
  await browser?.close()
  server.close()
  server.closeAllConnections()
}
