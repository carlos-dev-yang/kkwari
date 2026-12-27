// Real rendering tests. Keep the clipboard in memory and block non-local requests.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium, firefox, webkit } from 'playwright'
import { archives } from './archives.mjs'
import { root } from './document.mjs'
import { serve } from './local.mjs'

const axe = createRequire(import.meta.url).resolve('axe-core/axe.min.js')
const languages = ['', 'ko/']
const pages = ['index.html', 'guide.html', 'reference.html', 'print-club.html', 'architecture.html']
const routes = languages.flatMap(prefix => pages.map(page => prefix + page))
const option = process.argv[2] ?? '--chromium'
const engines = [chromium, firefox, webkit].filter(b => option === '--all' || option === '--' + b.name())
if (!engines.length || process.argv.length > 3) throw Error('Select --all, --chromium, --firefox or --webkit')
const temp = mkdtempSync(join(tmpdir(), 'kkwari offline site '))
const dir = join(temp, 'site')
const errors = []

function observe(page, allowed) {
  page.setDefaultTimeout(6000)
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('requestfailed', r => errors.push(r.url() + ' ' + r.failure()?.errorText))
  page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + r.url()) })
  return page.route('**/*', route => {
    const url = route.request().url()
    if (url.startsWith(allowed) || url.startsWith('data:')) return route.continue()
    errors.push('Unexpected request ' + url)
    return route.abort()
  })
}

async function inspect(page, label, zoom, javaScriptEnabled = true) {
  // With scripting disabled in Firefox, measure the system fonts synchronously.
  if (javaScriptEnabled) await page.evaluate(() => document.fonts.ready)
  const issues = await page.evaluate(zoom => {
    document.documentElement.style.fontSize = zoom + '%'
    const issues = []
    const box = selector => document.querySelector(selector).getBoundingClientRect()
    if (document.documentElement.scrollWidth > innerWidth + 1) issues.push('horizontal overflow')
    if (box('.brand svg').width < 88) issues.push('collapsed wordmark')
    const menu = [...document.querySelectorAll('.masthead nav a')]
    if (zoom === 100 && menu.at(-1).offsetTop !== menu.at(-2).offsetTop) issues.push('isolated last menu link')
    if (box('h1').height < 22 || !document.querySelector('main').textContent.trim()) issues.push('empty content')
    for (const img of document.images) if (!img.complete || !img.naturalWidth) issues.push('missing image')
    for (const table of document.querySelectorAll('.measurements table')) {
      if (table.caption.clientWidth < table.clientWidth * .9) issues.push('collapsed table caption')
      const inline = getComputedStyle(table).display === 'table'
      const selectors = inline ? 'thead th, td' : 'td'
      for (const cell of table.querySelectorAll(selectors)) {
        const range = document.createRange()
        range.selectNodeContents(cell)
        if (range.getClientRects().length > 1 && !/\s/.test(cell.textContent))
          issues.push('split table label or value ' + cell.textContent)
      }
    }
    for (const el of document.querySelectorAll('header a, button, .label, .primary, table, pre')) {
      if (!el.getClientRects().length) continue
      const b = el.getBoundingClientRect()
      if (b.left < -1 || b.right > innerWidth + 1) issues.push('overhang ' + el.className)
      if (el.matches('button,header a') && Math.min(b.width, b.height) < 24) issues.push('small target ' + el.className)
      if (el.matches('pre') && el.scrollWidth > el.clientWidth + 1) issues.push('code clipped')
    }
    return issues
  }, zoom)
  if (issues.length) errors.push(label + ' at ' + zoom + '% · ' + issues.join(', '))
}

async function audit(page, label) {
  await page.addScriptTag({ path: axe })
  const issues = await page.evaluate(async () => {
    const result = await window.axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] },
      resultTypes: ['violations'],
    })
    return result.violations.map(v => [v.id, v.nodes.map(n => n.target.join(' ')).slice(0, 4)])
  })
  if (issues.length) errors.push(label + ' · axe ' + JSON.stringify(issues))
}

async function layouts(browser, url) {
  const primary = browser.browserType() === chromium
  const page = await browser.newPage()
  await observe(page, url)
  for (const file of routes) {
    await page.goto(url + file)
    assert.equal(await page.locator('h1').count(), 1)
    for (const width of [1440, 390, 320, 768, 940, 1280]) {
      await page.setViewportSize({ width, height: width < 500 ? 844 : 900 })
      const theme = width === 390 ? 'dark' : 'light'
      await page.emulateMedia({ colorScheme: theme })
      const label = file + ' ' + width
      await inspect(page, label, 100)
      if (primary && [1440, 390].includes(width)) {
        await page.waitForFunction(mode => document.documentElement.dataset.theme === mode, theme)
        await audit(page, label)
      }
      await inspect(page, label, 200)
    }
    if (primary) {
      await page.emulateMedia({ media: 'print' })
      await inspect(page, file + ' print', 100)
      assert.equal(await page.locator('button:visible').count(), 0)
      await page.emulateMedia({ media: 'screen' })
    }
  }
  await page.close()
}

async function interactions(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 920 }, colorScheme: 'light' })
  await observe(page, url)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async text => { window.exampleCopy = text } },
    })
  })
  await page.goto(url + 'index.html')
  // On macOS, WebKit uses Option+Tab to include ordinary links in keyboard navigation.
  const key = browser.browserType() === webkit && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab'
  await page.keyboard.press(key)
  assert.equal(await page.locator('.skip:focus-visible').count(), 1, 'first tab reaches skip link')
  await page.keyboard.press('Enter')
  await page.locator('main:focus').waitFor()
  await page.locator('.copy-button').press('Enter')
  await page.locator('.feedback:not(:empty)').waitFor()
  assert.match(await page.getByRole('status').textContent(), /install/i)
  assert.equal(await page.evaluate(() => window.exampleCopy), 'npm install --save-dev ./kkwari-0.4.0.tgz')
  await page.locator('.theme').press('Space')
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark')
  for (const prefix of ['', 'ko/']) {
    await page.locator('a[href="reference.html#bot"]').press('Enter')
    await page.waitForURL(url + prefix + 'reference.html#bot')
    assert.match(await copyExample('bot'), /actions\.find[\s\S]+app\.stdin\.end/)
    await page.locator('.brand').press('Enter')
    await page.waitForURL(url + prefix + 'index.html')
    await page.locator('a[href="reference.html#mcp"]').press('Enter')
    await page.waitForURL(url + prefix + 'reference.html#mcp')
    await page.locator('#mcp').waitFor()
    assert.deepEqual(JSON.parse(await copyExample('mcp')).args, ['mcp', 'meter'])
    await page.locator('.language').press('Enter')
    const other = prefix ? '' : 'ko/'
    await page.waitForURL(url + other + 'reference.html#mcp')
    await page.locator('.brand').press('Enter')
    await page.waitForURL(url + other + 'index.html')
  }
  await page.locator('.primary').press('Enter')
  await page.waitForURL(url + 'guide.html')
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
  await page.locator('.contents a[href="#show"]').press('Enter')
  await page.waitForURL(url + 'guide.html#show')
  await page.locator('.contents a[href="#show"][aria-current="location"]').waitFor()
  await page.locator('.language').press('Enter')
  await page.waitForURL(url + 'ko/guide.html#show')
  assert.equal(await page.locator('html').getAttribute('lang'), 'ko')
  for (const snippet of await page.locator('.snippet').all()) {
    await snippet.locator('button').press('Enter')
    const code = await snippet.locator('code').textContent()
    assert.equal(await page.evaluate(() => window.exampleCopy), code)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('details:not([open]) summary').press('Enter')
  await page.locator('details[open] a[href="#check"]').press('Enter')
  await page.waitForURL(url + 'ko/guide.html#check')
  assert.equal(await page.locator('details[open]').count(), 0)
  await page.locator('#check:focus').waitFor()
  await page.setViewportSize({ width: 1300, height: 920 })
  await page.locator('details[open] a[href="#connect"]').press('Enter')
  await page.waitForURL(url + 'ko/guide.html#connect')
  await page.locator('.contents a[href="#connect"][aria-current="location"]').waitFor()
  await page.locator('a[href="reference.html#tools"]').press('Enter')
  await page.waitForURL(url + 'ko/reference.html#tools')
  await page.locator('.contents a[href="#tools"][aria-current="location"]').waitFor()
  await page.locator('.language').press('Enter')
  await page.waitForURL(url + 'reference.html#tools')
  async function copyExample(name) {
    const snippet = page.locator('.snippet:has([data-example="' + name + '"])')
    await snippet.locator('button').press('Enter')
    const code = await snippet.locator('code').textContent()
    assert.equal(await page.evaluate(() => window.exampleCopy), code)
    const feedback = await snippet.locator('.feedback').textContent()
    assert.equal(feedback, await snippet.locator('button').getAttribute('data-copied'))
    if (name === 'bot') assert.match(feedback, /Node\.js/)
    if (name === 'mcp') assert.match(feedback, /MCP/)
    return code
  }
  assert.equal(JSON.parse(await copyExample('input')).action, 'meter.add')
  assert.deepEqual(JSON.parse(await copyExample('mcp')).args, ['mcp', 'meter'])
  await page.locator('.contents a[href="#reads"]').press('Enter')
  await page.waitForURL(url + 'reference.html#reads')
  await page.locator('.language').press('Enter')
  await page.waitForURL(url + 'ko/reference.html#reads')
  assert.equal(JSON.parse(await copyExample('routes')).routes[0].query.itemId, 'sku')
  assert.equal(JSON.parse(await copyExample('ink')).paper.qty, 42)
  assert.match(await copyExample('lookup'), /app\.flows\.stock/)
  await page.locator('.language').press('Enter')
  await page.waitForURL(url + 'reference.html#reads')
  await page.locator('.contents a[href="#controller"]').press('Enter')
  await page.waitForURL(url + 'reference.html#controller')
  const summary = await copyExample('startup')
  assert.match(summary, /app\.flows\.meter\.watch\(/)
  assert.doesNotMatch(summary, /startKkwari\(/)
  await page.locator('a[href="architecture.html#detach"]').press('Enter')
  await page.waitForURL(url + 'architecture.html#detach')
  await page.locator('.contents a[href="#detach"][aria-current="location"]').waitFor()
  assert.match(await copyExample('probe'), /screen\.detach\(\)[\s\S]+await saved\(/)
  await page.locator('.contents a[href="#reproduce"]').press('Enter')
  await page.waitForURL(url + 'architecture.html#reproduce')
  await page.locator('.language').press('Enter')
  await page.waitForURL(url + 'ko/architecture.html#reproduce')
  await page.locator('#reproduce').waitFor()
  const observed = await page.locator('#reproduce ~ table tbody tr:last-child td').allTextContents()
  assert.deepEqual(observed.slice(0, 2), ['1', '2'])
  await page.locator('.contents a[href="#measurement"]').press('Enter')
  await page.waitForURL(url + 'ko/architecture.html#measurement')
  for (const ko of [true, false]) {
    const tasks = page.getByRole('table', { name: ko ? /업무 변경/ : /Changing business rules/ })
    const views = page.getByRole('table', { name: ko ? /두 번째 화면/ : /second view/ })
    await tasks.waitFor()
    assert.deepEqual(await tasks.getByRole('cell').allTextContents(), ['28.4', '23.8', '24.5', '32.4'])
    assert.deepEqual(await views.getByRole('cell').allTextContents(), ['14.1', '824', '14.4', '795', '13.0', '635.5'])
    await page.locator('.language').press('Enter')
    await page.waitForURL(url + (ko ? '' : 'ko/') + 'architecture.html#measurement')
  }
  await page.locator('footer a').press('Enter')
  await page.waitForURL(url + 'ko/architecture.html#license')
  await page.close()
}

// WebKit may navigate into a local archive even when an anchor has download.
// Check the exported files with and without JavaScript, including a nested web root.
async function downloads(browser, url) {
  const local = pathToFileURL(dir + '/').href
  for (const base of [local, url]) for (const javaScriptEnabled of [false, true]) {
    const active = base === url && javaScriptEnabled
    const page = await browser.newPage({ javaScriptEnabled, viewport: { width: 320, height: 720 } })
    await observe(page, base)
    if (!active) page.on('download', d => errors.push('Unexpected download ' + d.url()))
    for (const file of routes) {
      const target = base + file
      await page.goto(target)
      const link = page.locator('a[download], a[href*="downloads/"]')
      const path = page.locator('.bundle-file code')
      const supplied = /(?:index|guide|print-club)\.html$/.test(file)
      assert.equal(await link.count(), Number(supplied && active), target)
      assert.equal(await path.count(), Number(supplied && !active), target)
      if (!supplied) continue

      const name = file.endsWith('print-club.html') ? 'print-club.zip' : 'kkwari-0.4.0.tgz'
      const relative = 'downloads/' + name
      if (active) {
        assert.equal(await link.innerText(), file.startsWith('ko/') ? name + ' 받기' : 'Download ' + name)
        const [download] = await Promise.all([page.waitForEvent('download'), link.press('Enter')])
        assert.equal(download.url(), url + relative)
        assert.equal(download.suggestedFilename(), name)
        assert.deepEqual(readFileSync(await download.path()), readFileSync(join(dir, relative)))
      } else {
        assert.equal(await path.innerText(), relative)
        assert.equal(await path.isVisible(), true)
        const guidance = await page.locator('.bundle-file').innerText()
        assert.equal(guidance.includes(file.startsWith('ko/') ? '기본 주소' : 'base URL'), !javaScriptEnabled)
        await path.click()
        assert.equal(await page.evaluate(() => window.getSelection().toString()), relative)
        await inspect(page, target, 100, javaScriptEnabled)
        await inspect(page, target, 200, javaScriptEnabled)
      }
      assert.equal(page.url(), target)
    }
    await page.close()
  }
}

async function fallback(browser, url) {
  const denied = await browser.newPage({ viewport: { width: 320, height: 720 } })
  await observe(denied, url)
  await denied.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('Storage denied') } })
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => { throw new Error('Denied') } } })
  })
  await denied.goto(url + 'ko/index.html')
  await denied.locator('.theme').click()
  assert.equal(await denied.locator('html').getAttribute('data-theme'), 'dark')
  await denied.locator('.copy-button').click()
  await denied.locator('.feedback:not(:empty)').waitFor()
  assert.match(await denied.locator('.feedback').innerText(), /선택/)
  assert.equal(await denied.evaluate(() => window.getSelection().toString()), 'npm install --save-dev ./kkwari-0.4.0.tgz')
  await denied.close()

  // WebKit offline emulation blocks file: itself. The request guard below still
  // aborts every network request and fails the test if any was attempted.
  const local = await browser.newPage({ offline: browser.browserType() !== webkit, viewport: { width: 390, height: 844 } })
  await observe(local, root.href)
  for (const file of routes) {
    await local.goto(new URL(file, root).href)
    await inspect(local, 'offline ' + file, 100)
    assert.equal(await local.locator('.theme:visible').count(), 1)
  }
  await local.close()

  const plain = await browser.newPage({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } })
  await observe(plain, url)
  for (const file of routes) {
    await plain.goto(url + file)
    assert.equal(await plain.locator('button:visible').count(), 0)
    assert.equal(await plain.locator('main:visible').count(), 1)
    if (!file.endsWith('index.html')) assert(await plain.locator('.contents a:visible').count() > 1)
  }
  await plain.locator('.language').click()
  await plain.waitForURL(url + 'architecture.html')
  await plain.locator('article a[href="#reproduce"]').click()
  await plain.waitForURL(url + 'architecture.html#reproduce')
  for (const prefix of ['', 'ko/']) {
    await plain.goto(url + prefix + 'index.html')
    await plain.locator('a[href="reference.html#mcp"]').click()
    await plain.waitForURL(url + prefix + 'reference.html#mcp')
    assert(await plain.locator('#mcp').isVisible())
  }
  await plain.close()
}

let server
try {
  const { pack, zip } = archives(temp)
  execFileSync(process.execPath, [fileURLToPath(new URL('export.mjs', root)), dir, '--package', pack(), '--club', zip()])
  const files = readdirSync(dir, { recursive: true }).filter(name => name.includes('.'))
  server = await serve(dir, files, { prefix: '/review/kkwari/' })
  for (const engine of engines) {
    const adapter = process.env.KKWARI_PLAYWRIGHT_FIREFOX
    const launcher = engine === firefox && adapter ? createRequire(import.meta.url)(adapter).firefox : engine
    const browser = await launcher.launch({ timeout: 30000 })
    console.log(engine.name(), browser.version())
    try {
      await downloads(browser, server.url)
      assert.deepEqual(errors, [])
      console.log('  6 HTTP downloads · local file paths · no JS on disk and over HTTP')
      await layouts(browser, server.url)
      assert.deepEqual(errors, [])
      console.log('  ' + routes.length + ' pages · 6 widths · 100% and 200%' +
        (engine === chromium ? ' · print · ' + 2 * routes.length + ' axe scans' : ''))
      await interactions(browser, server.url)
      await fallback(browser, server.url)
      assert.deepEqual(errors, [])
      console.log('  keyboard · fragments · copy · denied permissions · theme · offline · no JS')
    } finally {
      await browser.close()
    }
  }
} finally {
  server?.close()
  rmSync(temp, { recursive: true, force: true })
}
