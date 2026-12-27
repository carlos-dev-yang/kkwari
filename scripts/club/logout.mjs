// Two documents share a real login cookie. Delay or drop the first logout
// response after Go handles it. No login, authorization or saved result is mocked.
import assert from 'node:assert/strict'
import { controlledLink } from './link.mjs'

const by = (page, id) => page.getByTestId(id)
const enabled = (page, id) => by(page, id).and(page.locator(':enabled')).waitFor()

async function home(page, actor) {
  const [allowed, forbidden] = actor === 'mina' ? ['cast-blue', 'finish'] : ['finish', 'cast-blue']
  await enabled(page, allowed)
  assert.equal(await by(page, forbidden).and(page.locator(':enabled')).count(), 0)
  assert.equal(await by(page, 'actor').innerText(), actor)
  assert.equal(await by(page, 'session-ended').count(), 0)
  assert.equal(page.workers().length, 1)
}

async function login(page, actor, codes) {
  await by(page, 'login-name').selectOption(actor)
  await by(page, 'login-code').fill(codes[actor])
  await by(page, 'login-submit').click()
  await home(page, actor)
}

async function identity(page, actor) {
  const me = await page.evaluate(async () => {
    const response = await fetch('/api/me', { cache: 'no-store' })
    const { actor, id } = response.ok ? await response.json() : {}
    return { status: response.status, actor, id }
  })
  assert.equal(me.status, 200, 'replacement login must remain authenticated')
  assert.equal(me.actor, actor)
  const cookies = await page.context().cookies(new URL('/api/me', page.url()).href)
  assert.equal(cookies.length, 1)
  assert(cookies[0].httpOnly && cookies[0].value)
  return { id: me.id, cookie: cookies[0].value }
}

// The browser supplies the replacement cookie even when an old document
// submits its original session header. The account name alone cannot bind it.
function rejectedLogout(page, id) {
  return page.evaluate(async (id) => {
    const headers = { 'Content-Type': 'application/json' }
    if (id) headers['X-Kkwari-Session'] = id
    return (await fetch('/api/logout', { method: 'POST', headers, body: '{}' })).status
  }, id)
}

const signout = '/api/logout'

// A completed Playwright route does not prove the page resumed. Observe
// the browser separately from the real HTTP exchanges on the loopback link.
function observe(page, id) {
  const observed = { posts: 0, reloads: 0, reads: 0, browserStatus: null, lostBeforeHeaders: false }
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (path === signout) {
      observed.posts++
      observed.bound = Boolean(id) && request.method() === 'POST' &&
        request.headers()['x-kkwari-session'] === id && /^\s*\{\s*\}\s*$/.test(request.postData())
    }
    if (request.isNavigationRequest()) observed.reloads++
    if (path === '/api/me' && request.method() === 'GET') observed.reads++
  })
  page.on('response', (response) => {
    if (new URL(response.url()).pathname === signout) observed.browserStatus = response.status()
  })
  page.on('requestfailed', (request) => {
    // Chromium can cancel the already received 204 during the ensuing reload.
    if (new URL(request.url()).pathname === signout && observed.browserStatus === null)
      observed.lostBeforeHeaders = true
  })
  return observed
}

export async function logout({ browser, url, codes, ledger }) {
  async function replace(actor, lost) {
    const context = await browser.newContext()
    const draft = actor + (lost ? ' 응답 유실 후 초안' : ' 응답 지연 중 초안')
    let step = 'login', link, observed
    try {
      link = await controlledLink(url)
      const logoutCount = () => link.log.filter((entry) => entry.action === signout).length
      // Arm before navigation so the logout cannot reuse a login socket.
      const reply = link.hold(signout)
      context.setDefaultTimeout(9000)
      const old = await context.newPage(), next = await context.newPage()
      let errors = 0
      for (const page of [old, next]) page.on('pageerror', () => errors++)
      await old.goto(link.url)
      await login(old, 'mina', codes)
      await next.goto(link.url)
      await home(next, 'mina')
      await by(old, 'post-body').fill('이전 탭에서 작성 중')
      const first = await identity(old, 'mina')
      const before = ledger()

      step = 'first logout'
      observed = observe(old, first.id)
      await by(old, 'logout').click()
      const { status, setsCookie } = await reply.reached()
      assert.equal(status, 204)
      if (lost) {
        step = 'connection loss before headers'
        reply.drop()
        await enabled(old, 'retry')
      }
      step = 'old session revocation'
      assert.equal(await by(old, 'post-body').count(), 0)
      assert.equal(await by(old, 'actor').count(), 0)
      await by(next, 'session-ended').waitFor()
      await by(next, 'retry').click()

      step = 'replacement login'
      await login(next, actor, codes)
      const current = await identity(next, actor)
      assert(current.cookie !== first.cookie)
      await by(next, 'post-body').fill(draft)
      await by(next, 'post-sku').selectOption('blue')
      await by(next, 'pause').click()
      await enabled(next, 'resume')

      step = lost ? 'retry must reload without another logout' : 'late 204 must preserve the new cookie'
      assert.deepEqual([observed.posts, observed.reloads, observed.reads, logoutCount()], [1, 0, 0, 1])
      assert.deepEqual([observed.browserStatus, observed.lostBeforeHeaders], [null, lost])
      if (lost) await by(old, 'retry').click()
      else reply.pass()
      await by(old, 'actor').or(by(old, 'login-submit')).first().waitFor()
      const { posts, reloads, reads, bound, browserStatus, lostBeforeHeaders } = observed
      assert.deepEqual([browserStatus, lostBeforeHeaders], lost ? [null, true] : [204, false])
      const wirePosts = logoutCount()
      assert.deepEqual([posts, reloads, reads, wirePosts], [1, 1, 1, 1])
      const after = await identity(next, actor)
      assert(after.cookie === current.cookie && after.id === current.id)
      step = 'logout binding and session rotation'
      assert(bound)
      assert.equal(setsCookie, false)
      assert(typeof current.id === 'string' && current.id && current.id !== first.id)
      await home(old, actor)
      assert.equal(await by(old, 'post-body').inputValue(), '')

      step = 'reject missing or stale logout header'
      const missing = await rejectedLogout(next)
      const stale = await rejectedLogout(next, first.id)
      assert.deepEqual([missing, stale], [403, 403])
      assert.equal(logoutCount(), 3)
      const kept = await identity(next, actor)
      assert(kept.cookie === current.cookie && kept.id === current.id)
      await home(next, actor)
      assert.equal(await by(next, 'post-body').inputValue(), draft)
      assert.equal(await by(next, 'post-sku').inputValue(), 'blue')
      assert(await by(next, 'resume').isEnabled())
      assert.equal(ledger().Posts.length, before.Posts.length)

      step = 'publish from replacement session'
      await by(next, 'publish').click()
      await Promise.all([old, next].map((page) => page.getByText(draft, { exact: true }).waitFor()))
      const db = ledger()
      const saved = db.Posts.filter((post) => post.Body === draft)
      assert.equal(db.Posts.length, before.Posts.length + 1)
      assert.deepEqual(saved.map((post) => [post.Account, post.SKU]), [[actor, 'blue']])
      const writes = Object.entries(db.Operations).filter(([key]) => !Object.hasOwn(before.Operations, key))
      assert.equal(writes.length, 1)
      assert(writes[0][0].startsWith(actor + '/social/') && writes[0][1].Action === 'social.publish')
      assert.equal(errors, 0)
      return {
        status, browserStatus, lostBeforeHeaders, setsCookie, posts, wirePosts, reloads, reads,
        bound, missing, stale,
        cookieKept: true, draftKept: true,
        savedBy: saved[0].Account, saved: saved.length,
      }
    } catch (error) {
      // Playwright diagnostics can contain login fields, URLs or cookie values.
      const signals = observed ? ' ' + JSON.stringify(observed) : ''
      throw Error('Logout ' + (lost ? 'loss' : 'delay') + ' → ' + actor + ' failed during ' + step +
        ' (' + error.name + ')' + signals)
    } finally {
      await Promise.all([context.close(), link?.close()])
    }
  }
  return {
    delayed: await replace('curator', false),
    lost: await replace('curator', true),
    sameActorDelayed: await replace('mina', false),
    sameActorLost: await replace('mina', true),
  }
}
