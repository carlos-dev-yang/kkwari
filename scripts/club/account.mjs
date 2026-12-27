// The display name and available commands must come from the same
// authenticated start. Deliberately let a real earlier /me result arrive late.
import assert from 'node:assert/strict'
import { until, openProbe } from './probe.mjs'

export async function switchAccount({ browser, url, codes, ledger }) {
  const ctx = await browser.newContext()
  const release = Promise.withResolvers()
  try {
    ctx.setDefaultTimeout(9000)
    const loginPage = await ctx.newPage(),
      tab = await ctx.newPage()
    const errors = []
    for (const p of [loginPage, tab]) p.on('pageerror', (err) => errors.push(err.message))
    await loginPage.goto(url)
    await loginPage.getByTestId('login-submit').waitFor()
    const login = async (name) => {
      const code = await loginPage.evaluate(
        async ({ name, password }) =>
          (
            await fetch('/api/login', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ name, password }),
            })
          ).status,
        { name, password: codes[name] },
      )
      assert.equal(code, 200)
    }
    await login('mina')
    let original
    await tab.route(
      '**/api/me',
      async (route) => {
        const response = await route.fetch()
        original = (await response.json()).actor
        await release.promise
        await route.fulfill({ response })
      },
      { times: 1 },
    )
    await tab.goto(url)
    await until(() => original, 'old identity response')
    assert.equal(original, 'mina')
    await login('curator')
    release.resolve()
    await tab.getByTestId('market').waitFor()
    await tab.getByTestId('finish').waitFor()
    const name = tab.locator('#account strong')
    assert.equal(await name.textContent(), 'curator', 'signed-in name and controls disagree')
    assert.equal(await tab.locator('[data-testid=cast-blue]:enabled').count(), 0)
    await tab.getByTestId('finish').click()
    await tab.getByTestId('next').waitFor()
    const db = ledger()
    assert(!db.Gallery.Open)
    assert.equal(
      Object.entries(db.Operations).filter(
        ([k, v]) => k.startsWith('curator/gallery/') && v.Action === 'gallery.finish',
      ).length,
      1,
    )
    await login('mina')
    await tab.getByTestId('session-ended').waitFor()
    assert.equal(await name.count(), 0)
    assert.equal(await tab.getByTestId('next').count(), 0)
    assert.deepEqual(errors, [])
    return { early: original, owner: 'curator', savedBy: 'curator', revoked: true }
  } finally {
    release.resolve()
    await ctx.close()
  }
}

// Reopen a persisted store using fresh credentials. Try the old login code
// and a previously accepted session value independently of the new TCP port.
export async function restart(browser, deployment, previous) {
  const old = previous.ledger()
  assert.equal(old.Orders.length, 1)
  const cookie = async (service, password) => {
    const login = await fetch(service.url + '/api/login', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: service.url,
      },
      body: JSON.stringify({ name: 'mina', password }),
    })
    await login.body?.cancel()
    return { status: login.status, raw: login.headers.get('set-cookie')?.split(';')[0] }
  }
  const token = await cookie(previous, previous.codes.mina)
  assert.equal(token.status, 200)
  assert(token.raw)
  const check = async (service) => {
    const response = await fetch(service.url + '/api/session', {
      headers: {
        cookie: 'club_' + new URL(service.url).port + '=' + token.raw.slice(token.raw.indexOf('=') + 1),
      },
    })
    await response.body?.cancel()
    return response.status
  }
  assert.equal(await check(previous), 200)
  await deployment.stop()
  const next = await deployment.start()
  assert.equal(await check(next), 401)
  assert.equal((await cookie(next, previous.codes.mina)).status, 401)
  const db = next.ledger()
  assert.deepEqual(db.Operations, old.Operations)
  assert.deepEqual(db.Orders, old.Orders)
  assert.deepEqual(db.Posts, old.Posts)
  assert.deepEqual(db.Gallery.Votes, { mina: 'blue', jun: 'coast' })
  const client = await openProbe(browser, next, 'mina')
  try {
    const market = await client.view('market')
    assert.equal(market.orders.length, 1)
    assert.equal(market.orders[0].orderNumber, old.Orders[0].Number)
    assert.equal(market.orders[0].amountKrw, 56000)
    assert(
      (await client.view('social')).posts.some((p) => p.body === 'Two views, one receipt.' && !p.canDelete),
    )
    const gallery = await client.view('gallery')
    assert.equal(gallery.total, 2)
    assert.equal(gallery.choice, 'blue')
    assert.deepEqual(client.errors, [])
    return { oldCookie: 401, oldPassword: 401, orders: 1, amountKrw: 56000, post: true, votes: 2 }
  } finally {
    await client.close()
  }
}
