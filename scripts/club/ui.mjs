// Run from the development checkout. Only the supplied built app is served.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { accessSync, constants, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { chromium } from 'playwright'

const by = (page, id) => page.getByTestId(id)
const click = (page, id) => by(page, id).click()
const shown = (page, id, hasText) => by(page, id).filter({ hasText }).waitFor()
const gone = (page, id) => by(page, id).waitFor({ state: 'detached' })
const noOverflow = async page => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))

async function keyboard(page, sibling) {
  await noOverflow(page)
  await by(page, 'add-blue').press('Enter')
  await shown(page, 'cart-total', /^31,000원$/)
  assert.ok(await by(page, 'add-blue').evaluate(node => node === document.activeElement), 'keyboard focus after add')
  await by(page, 'post-body').fill('작성 중')
  await click(page, 'nav-home')
  assert.equal(await by(page, 'post-body').inputValue(), '작성 중')
  await click(page, 'cart-clear')
  await by(page, 'dismiss').press('Escape')
  await gone(page, 'cart-clear-confirm')
  await click(page, 'cart-clear')
  const retained = await by(page, 'cart-clear-confirm').elementHandle()
  await shown(sibling, 'cart-total', /^31,000원$/)
  await click(sibling, 'cart-add-blue')
  await shown(page, 'cart-total', /^56,000원$/)
  await gone(page, 'cart-clear-confirm')
  assert.ok(await retained.evaluate(button => !button.isConnected && !button.onclick && button.disabled))
  await noOverflow(page)
}

// Drop only genuine replies, after the server has handled both requests.
async function lostReplies(page, ledger, text, edit) {
  const statuses = []
  const intercept = async route => {
    const { action } = route.request().postDataJSON()
    if (action !== 'social.publish' && action !== 'social.status') return route.continue()
    const response = await route.fetch()
    statuses.push([action, response.status()])
    if (statuses.length <= 2) return route.abort()
    return route.fulfill({ response })
  }
  await page.context().route('**/api/effects', intercept)
  const draft = by(page, 'post-body')
  await draft.fill(text)
  await click(page, 'publish')
  await by(page, 'social-status').waitFor()
  assert.ok(await by(page, 'publish').isDisabled())
  assert.equal(await draft.inputValue(), text)
  if (edit) await draft.fill(edit)
  await click(page, 'social-status')
  await by(page, 'publish').and(page.locator(':enabled')).waitFor()
  await page.getByRole('article').getByText(text, { exact: true }).waitFor()
  assert.equal(await draft.inputValue(), edit)
  assert.deepEqual(statuses, [['social.publish', 200], ['social.status', 200], ['social.status', 200]])
  assert.equal(ledger().Posts.filter(post => post.Body === text).length, 1)
  await page.context().unroute('**/api/effects', intercept)
}

async function lostLogout(page, id) {
  let sent = 0, bound = false, accepted = false
  const checkMarkup = async () => assert.ok(!(await page.content()).includes(id), 'session ID in markup')
  await checkMarkup()
  page.on('request', request => {
    if (new URL(request.url()).pathname !== '/api/logout') return
    sent++
    bound = Boolean(id) && request.headers()['x-kkwari-session'] === id
  })
  await page.route('**/api/logout', async route => {
    const response = await route.fetch()
    accepted = response.status() === 204
    await route.abort()
  }, { times: 1 })
  await click(page, 'logout')
  await shown(page, 'startup-error', /로그인 상태만 확인/)
  await noOverflow(page)
  await checkMarkup()
  assert.ok(accepted, 'the server accepted the logout before its reply was lost')
  await click(page, 'retry')
  await by(page, 'login-submit').waitFor()
  assert.equal(sent, 1, 'retry must check admission without sending logout again')
  assert.ok(bound, 'logout belongs to the session that admitted this document')
}

const chartDot = page => by(page, 'pulse').locator('.indicator').evaluate(dot =>
  getComputedStyle(dot, '::before').display !== 'none')

// A failed refresh on an open channel must not look live or disconnected.
async function delayed(page) {
  const online = () => by(page, 'pulse').and(page.locator('[data-connection=online]')).waitFor()
  const dropTick = route => route.request().postDataJSON().action === 'pulse.tick' ? route.abort() : route.continue()
  const expectDelay = async () => {
    await shown(page, 'pulse-connection', /갱신.*지연.*마지막/)
    assert.doesNotMatch(await by(page, 'pulse-connection').textContent(), /다시 연결/)
    assert.equal(await by(page, 'pulse').getAttribute('data-connection'), 'delayed')
    await by(page, 'chart').getByRole('img').waitFor()
    assert.equal(await chartDot(page), false)
    await noOverflow(page)
  }
  await online()
  assert.equal(await chartDot(page), true)
  await page.context().route('**/api/effects', dropTick)
  try {
    await expectDelay()
    for (const key of ['market', 'social', 'gallery']) assert.equal(await by(page, key + '-connection').textContent(), '')
    await click(page, 'nav-pulse')
    await expectDelay()
    await click(page, 'nav-home')
  } finally {
    await page.context().unroute('**/api/effects', dropTick)
  }
  await online()
  assert.equal(await by(page, 'pulse-connection').textContent(), '')
  assert.equal(await chartDot(page), true)
}

// Suspend only this test's child. The real Worker detects transport loss
// and reconnects after Go resumes. No business responses are synthesized.
async function outage(page) {
  const keys = ['market', 'social', 'pulse', 'gallery']
  assert.ok(await by(page, 'market').getAttribute('data-connection'), '--disconnect requires app.connection')
  const channels = state => Promise.all(keys.map(key =>
    by(page, key).and(page.locator('[data-connection=' + state + ']')).waitFor({ timeout: 24000 })))
  await channels('online')
  const first = await by(page, 'market-connection').elementHandle()
  try {
    assert.ok(server.kill('SIGSTOP'))
    await channels('reconnecting')
    for (const key of keys) await shown(page, key + '-connection', /다시 연결/)
    await shown(page, 'market-connection', /마지막/)
    await shown(page, 'cart-total', /^56,000원$/)
    assert.equal(await by(page, 'post-body').inputValue(), '작성 중')
    // Local review still works while writes are restricted by the controller.
    await click(page, 'review')
    await by(page, 'back').waitFor()
    assert.ok(await by(page, 'order').isDisabled())
    await click(page, 'back')
    await by(page, 'review').waitFor()
    assert.equal(await chartDot(page), false)
    await noOverflow(page)
    await click(page, 'nav-market')
    await shown(page, 'market-connection', /마지막/)
    assert.ok(await first.evaluate(node => !node.isConnected && !node.textContent))
    await click(page, 'nav-home')
    await channels('reconnecting')
  } finally {
    server.kill('SIGCONT')
  }
  await channels('online')
  for (const key of keys) assert.equal(await by(page, key + '-connection').textContent(), '')
  await shown(page, 'cart-total', /^56,000원$/)
}

async function exercise(browser, { url, codes }, ledger) {
  const errors = []
  async function open(actor, context) {
    const page = await context.newPage()
    page.setDefaultTimeout(8000)
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(url)
    if (actor) {
      await noOverflow(page)
      await by(page, 'login-name').selectOption(actor)
      await by(page, 'login-code').fill(codes[actor])
      await by(page, 'login-code').press('Enter')
    }
    await by(page, 'add-blue').or(page.getByRole('alert').filter({ hasText: /\S/ })).first().waitFor()
    assert.equal(await page.getByRole('alert').count(), 0, 'app startup')
    if (actor) assert.equal(await by(page, 'actor').innerText(), actor)
    return page
  }
  function newContext() {
    return browser.newContext({ viewport: { width: 320, height: 750 } })
  }
  const context = await newContext()
  const offline = route => route.request().postDataJSON().action.startsWith('pulse.') ? route.abort() : route.continue()
  await context.route('**/api/effects', offline)
  const page = await open('mina', context)
  await by(page, 'pulse-retry').waitFor()
  assert.ok(await by(page, 'add-blue').isEnabled())
  await context.unroute('**/api/effects', offline)
  await click(page, 'pulse-retry')
  await by(page, 'chart').getByRole('img').waitFor()
  if (disconnect) await delayed(page)
  const sibling = await open(null, context)
  await keyboard(page, sibling)
  await sibling.close()
  if (disconnect) await outage(page)
  await lostReplies(page, ledger, '회신을 잃은 글', '')
  await lostReplies(page, ledger, '결과를 확인할 글', '편집 중인 다음 글')
  const curator = await open('curator', await newContext())
  const seconds = by(curator, 'timer-seconds')
  await seconds.fill('1')
  await seconds.press('Enter')
  await shown(curator, 'gallery-message', /입력/)
  await shown(page, 'vote-state', /진행 중/)
  await seconds.fill('60')
  await seconds.press('Enter')
  await shown(page, 'vote-state', /초 남음/)
  await noOverflow(curator)

  const draft = await by(page, 'post-body').elementHandle()
  const button = await by(page, 'add-blue').elementHandle()
  let admitted
  await context.route('**/api/me', async route => {
    const response = await route.fetch()
    admitted = (await response.json()).id
    await route.fulfill({ response })
  }, { times: 1 })
  const other = await open(null, context)
  await lostLogout(other, admitted)
  await by(page, 'session-ended').waitFor()
  assert.ok(await draft.evaluate(field => !field.isConnected && field.disabled && !field.value))
  assert.ok(await button.evaluate(node => !node.isConnected && node.disabled && !node.onclick && !node.ariaLabel))
  await noOverflow(page)
  assert.deepEqual(errors, [])
}

const disconnect = process.argv[3] === '--disconnect'
if (process.argv.length !== (disconnect ? 4 : 3))
  throw Error('Usage: node scripts/club/ui.mjs <built-app-directory> [--disconnect]')
const cwd = resolve(process.argv[2])
const program = join(cwd, 'club')
accessSync(program, constants.X_OK)
const folder = mkdtempSync(join(tmpdir(), 'club-ui-'))
const file = join(folder, 'data.json')
const server = spawn(program, ['-addr', '127.0.0.1:0', '-data', file], { cwd, stdio: ['ignore', 'pipe', 'inherit'] })
const exited = once(server, 'exit')
let browser
try {
  const lines = createInterface({ input: server.stdout })
  const [header] = await once(lines, 'line', { signal: AbortSignal.timeout(6000) })
  const hello = JSON.parse(header)
  assert.match(hello.url, /^http:\/\/127\.0\.0\.1:\d+\/?$/)
  browser = await chromium.launch()
  await exercise(browser, hello, () => JSON.parse(readFileSync(file, 'utf8')))
  console.log('Print Club UI passed on Chromium' + (disconnect ? ' with a real interruption' : ''))
} finally {
  await browser?.close()
  server.kill()
  await exited
  rmSync(folder, { recursive: true, force: true })
}
