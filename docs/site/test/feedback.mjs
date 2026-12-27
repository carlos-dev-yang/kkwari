// Run separately from the static page tests. Never read or write the system clipboard.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { chromium, firefox, webkit } from 'playwright'
import { root } from './document.mjs'

const option = process.argv[2] ?? '--chromium'
const engines = [chromium, firefox, webkit].filter(b => option === '--all' || option === '--' + b.name())
if (!engines.length || process.argv.length > 3) throw Error('Select --all, --chromium, --firefox or --webkit')

// Different from the editorial copy, including literal markup and long recovery guidance.
const install = 'A · install'
const build = 'B · 빌드'
const counter = 'C · 카운터 <button>'
const selected = 'D · 선택된 텍스트를 복사하세요.'
const unavailable = 'E · 필요한 부분을 직접 선택한 다음 기기의 복사 메뉴를 사용하세요.'

async function exercise(browser) {
  const errors = []
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, hasTouch: true })
  page.setDefaultTimeout(4500)
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', m => { if (['warning', 'error'].includes(m.type())) errors.push(m.text()) })
  await page.route('**/*', route => {
    if (route.request().url().startsWith(root.href)) return route.continue()
    errors.push(route.request().url())
    return route.abort()
  })
  await page.addInitScript(() => {
    window.writes = []
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: text => new Promise((ok, deny) => window.writes.push({ text, ok, deny })) },
    })
  })
  const status = page.getByRole('status')
  const button = name => page.locator('.install-command, .snippet')
    .filter({ has: page.locator('code[data-example="' + name + '"]') }).locator('.copy-button')
  const settle = (index, result) => page.evaluate(([i, key]) => window.writes[i][key](), [index, result])
  const checkInline = async name => {
    const help = await status.boundingBox()
    const target = await button(name).boundingBox()
    const code = await page.locator('code[data-example="' + name + '"]').boundingBox()
    const { height, width } = page.viewportSize()
    assert(help.y >= 0 && help.y + help.height <= height + 1 && help.x >= 0 && help.x + help.width <= width + 1,
      'Feedback must fit at 200%')
    assert(help.y >= target.y + target.height - 1 && help.y + help.height <= code.y + 1,
      'Feedback must not cover the button or the code')
    assert(await status.evaluate(s => s.scrollWidth <= s.clientWidth &&
      document.documentElement.scrollWidth <= innerWidth))
  }
  const check = async (message, copied) => {
    assert.equal(await status.textContent(), message)
    assert.equal(await status.locator('*').count(), 0, 'Feedback must be plain text')
    assert.equal(await page.locator('.copy-button.copied').count(), copied ? 1 : 0)
    if (copied) assert(await button(copied).locator('.done').isVisible())
    assert.deepEqual(errors, [])
  }
  await page.clock.install()
  await page.goto(new URL('index.html', root).href)
  assert.equal(await status.getAttribute('aria-atomic'), 'true')
  await button('install').evaluate((el, value) => { el.dataset.copied = value }, install)
  await button('install').press('Enter')
  await check('')
  assert.equal(await page.evaluate(() => window.writes[0].text), 'npm install --save-dev ./kkwari-0.4.0.tgz')
  await settle(0, 'ok')
  await check(install, 'install')
  assert(await button('install').evaluate(b => b === document.activeElement))
  await page.clock.fastForward(5000)
  await check('')

  // A skip link changes the URL immediately. Its queued hashchange can arrive after
  // the next copy request. A later navigation must still retire a pending request.
  await button('install').evaluate(b => new Promise(resolve => {
    window.addEventListener('hashchange', () => resolve(), { once: true })
    location.hash = 'main'
    b.click()
  }))
  await settle(1, 'ok')
  await check(install, 'install')
  await button('install').evaluate(b => new Promise(resolve => {
    window.addEventListener('hashchange', () => resolve(), { once: true })
    b.click()
    location.hash = 'outcomes'
  }))
  await settle(2, 'ok')
  await check('')

  await page.goto(new URL('guide.html#show', root).href)
  await page.locator('.language').press('Enter')
  await page.waitForURL(new URL('ko/guide.html#show', root).href)
  await check('')
  await button('build').evaluate((el, value) => { el.dataset.copied = value }, build)
  await button('counter').evaluate((el, value) => { el.dataset.copied = value }, counter)
  await status.evaluate((el, data) => Object.assign(el.dataset, data), { selected, unavailable })

  // Permission replies can arrive out of order, even on repeated presses of one button.
  await button('build').press('Enter')
  await button('counter').press('Space')
  await status.evaluate(el => { window.liveParent = el.parentNode })
  await settle(1, 'ok')
  await settle(0, 'deny')
  await check(counter, 'counter')
  assert(await status.evaluate(el => el.parentNode === window.liveParent),
    'The live region must already be in place when the result arrives')
  assert.equal(await page.evaluate(() => getSelection().toString()), '')
  await button('build').press('Space')
  await check('')
  await button('build').press('Enter')
  await settle(3, 'deny')
  await settle(2, 'ok')
  await check(selected)
  const source = await page.locator('code[data-example="build"]').textContent()
  await page.clock.fastForward(10000)
  await check(selected)
  assert.equal(await page.evaluate(() => getSelection().toString()), source)
  assert(await button('build').evaluate(b => b === document.activeElement))
  await page.keyboard.press('Escape')
  await check('')

  // Collapsing the previous hint at pointer-down moves the next button out from under a tap.
  await page.setViewportSize({ width: 390, height: 844 })
  await button('build').tap()
  await settle(4, 'deny')
  await check(selected)
  await button('counter').tap()
  assert.equal(await page.evaluate(() => window.writes.length), 6, 'A single tap must reach the next button')
  await settle(5, 'ok')
  await check(counter, 'counter')
  assert.equal(await page.evaluate(() => getSelection().toString()), '')

  await page.setViewportSize({ width: 320, height: 620 })
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%' })
  const long = 'Copied the stock check and build commands for the new feature.'
  await button('build').evaluate((el, value) => { el.dataset.copied = value }, long)
  await button('build').tap()
  await settle(6, 'ok')
  await check(long, 'build')
  await checkInline('build')
  await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { value: undefined }) })
  await button('counter').tap()
  await check(selected)
  await checkInline('counter')
  assert.equal(await page.evaluate(() => getSelection().toString()),
    await page.locator('code[data-example="counter"]').textContent())
  const native = await page.evaluate(() => {
    const allowed = document.dispatchEvent(new Event('copy', { cancelable: true }))
    return allowed && getSelection().toString() === document.querySelector('code[data-example="counter"]').textContent
  })
  assert(native, 'Leave the text selected for the native Copy action')
  await check('')
  for (const failure of ['empty', 'throws', 'null']) {
    await page.evaluate(mode => {
      window.getSelection = () => {
        if (mode === 'throws') throw Error('Selection blocked')
        if (mode === 'null') return null
        return { removeAllRanges() {}, addRange() {}, toString: () => '' }
      }
    }, failure)
    await button('build').tap()
    await check(unavailable)
    await checkInline('build')
  }

  // Old markup can still copy or select the code. Do not invent localised prose in JS.
  await page.reload()
  await page.evaluate(() => {
    document.querySelectorAll('[data-copied]').forEach(el => delete el.dataset.copied)
    const data = document.querySelector('.feedback').dataset
    delete data.selected
    delete data.unavailable
  })
  await button('build').press('Enter')
  await settle(0, 'ok')
  await check('', 'build')
  await button('build').press('Enter')
  await settle(1, 'deny')
  await check('')
  assert.equal(await page.evaluate(() => getSelection().toString()), source)
  await button('build').press('Enter')
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })))
  await settle(2, 'ok')
  await check('')
}

for (const engine of engines) {
  const adapter = process.env.KKWARI_PLAYWRIGHT_FIREFOX
  const launcher = engine === firefox && adapter ? createRequire(import.meta.url)(adapter).firefox : engine
  const browser = await launcher.launch({ timeout: 15000 })
  try {
    await exercise(browser)
    console.log(engine.name(), browser.version(), '· copy, ordering, selection, touch, language and page lifecycle passed')
  } finally {
    await browser.close()
  }
}
