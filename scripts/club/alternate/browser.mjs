import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync, readdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { join } from 'node:path'

const { chromium } = createRequire(import.meta.url)('playwright')

export function browserAssets(dist) {
  const assets = new Map()
  for (const name of readdirSync(dist, { recursive: true })) {
    if (/\.(mjs|wasm)$/.test(name)) assets.set('/kit/' + name, readFileSync(join(dist, name)))
  }
  return assets
}

export async function exercise(assets, { manual = false, auditor = false, previous } = {}) {
  let serving = assets, workerAssets = assets
  const identity = {
    protocol: 'kkwari.session/1', id: randomUUID(), actor: 'dock_hand-7',
    permissions: { bins: auditor ? ['clerk', 'auditor'] : ['clerk'] },
  }
  const token = randomUUID()
  const cookie = 'warehouse=' + token
  const endpoint = manual ? '/dock/lookup' : '/dock/stored'
  const requests = [], errors = [], denied = {}
  let session = JSON.stringify(identity), revoke = false
  const server = createServer(async (req, res) => {
    const { method, headers, url } = req
    res.setHeader('cache-control', 'no-store')
    if (url === '/' || url === '/guest') {
      if (url === '/') res.setHeader('set-cookie', cookie + '; HttpOnly; Path=/; SameSite=Strict')
      return res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><link rel="icon" href="data:,">')
    }
    if (headers['sec-fetch-dest'] === 'worker') serving = workerAssets
    const key = url.split('?')[0]
    if (serving.has(key)) {
      const type = key.endsWith('.wasm') ? 'application/wasm' : 'text/javascript'
      return res.writeHead(200, { 'content-type': type }).end(serving.get(key))
    }
    requests.push(headers.cookie === cookie ? [method, url] : [method, url, 'no cookie'])
    res.setHeader('content-type', 'application/json')
    if (headers.cookie !== cookie) return res.writeHead(401).end()
    if (method === 'GET' && url === '/dock/access') return res.end(session)
    if (method !== 'POST' || url !== endpoint) return res.writeHead(404).end()
    let body = ''
    for await (const chunk of req) body += chunk
    try {
      assert.equal(headers.origin, origin)
      assert.equal(headers['x-kkwari-session'], identity.id)
      assert.equal(headers['content-type'], 'application/json')
      assert.deepEqual(JSON.parse(body), { action: 'bins.read', input: { itemId: 'bolt' } })
    } catch (error) {
      errors.push(error.message)
      return res.writeHead(400).end()
    }
    // Even a well-formed fact must be discarded on HTTP denial.
    res.writeHead(revoke ? 403 : 200).end('{"kind":"fact","api":1,"data":{"itemId":"bolt","available":17}}')
  })
  server.on('upgrade', (req, socket) => {
    errors.push('Unexpected WebSocket ' + req.url)
    socket.destroy()
  })
  const browser = await chromium.launch()
  const timeout = setTimeout(() => browser.close(), 45000)
  let origin
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    origin = 'http://127.0.0.1:' + server.address().port
    const login = ['GET', '/dock/access'], read = ['POST', endpoint]
    const page = await browser.newPage()
    page.setDefaultTimeout(7000)
    page.on('pageerror', (error) => errors.push(error.message))
    if (manual) {
      for (const [name, patch] of Object.entries({
        guest: {}, actorType: { actor: 7 }, actorValue: { actor: 'bad actor' }, id: { id: '' },
        duplicate: session.replace('"actor"', '"actor":"other","actor"'),
        protocol: { protocol: 'kkwari.session/99' }, roleType: { permissions: { bins: 'clerk' } },
        missing: { permissions: {} }, noEntry: { permissions: { bins: [] } },
        repeat: { permissions: { bins: ['clerk', 'clerk'] } },
        extra: { permissions: { bins: ['clerk', 'auditor'] } },
        sibling: { permissions: { bins: ['clerk'], tally: [] } },
      })) {
        session = typeof patch === 'string' ? patch : JSON.stringify({ ...identity, ...patch })
        await page.goto(origin + (name === 'guest' ? '/guest' : '/'))
        denied[name] = await page.evaluate(async () => {
          const { startKkwari, KkwariError } = await import('/kit/index.mjs')
          return startKkwari().then(() => 'OPEN', (e) => e instanceof KkwariError && e.code)
        })
        const reason = name === 'noEntry' ? /^(FORBIDDEN|NOT_ALLOWED)$/
          : /^(FORBIDDEN|EXPIRED|INVALID_RESPONSE|INVALID_SESSION|DUPLICATE_KEY)$/
        assert.match(denied[name], reason, name + ' returned ' + denied[name])
        assert.deepEqual(requests.splice(0), [name === 'guest' ? [...login, 'no cookie'] : login], name)
      }
    }
    session = JSON.stringify(identity)
    await page.goto(origin)
    const first = await page.evaluate(async () => {
      const { startKkwari, KkwariError } = await import('/kit/index.mjs')
      globalThis.code = (error) => error instanceof KkwariError && error.code
      const actor = await startKkwari({ actor: 'guest' }).catch(code)
      const grants = await startKkwari({ grants: ['clerk'] }).catch(code)
      globalThis.app = await startKkwari({ lang: 'en' })
      globalThis.c = app.controller
      globalThis.offer = (name) => c.getSnapshot()[name].actions[0]
      return [actor, grants, document.cookie, app.actor, Object.keys(app).sort(), Object.keys(c.getSnapshot()).sort()]
    })
    assert.deepEqual(first, ['INVALID_INPUT', 'INVALID_INPUT', '', identity.actor, ['actor', 'close', 'confirmed', 'controller', 'flows'], ['bins', 'tally']])
    assert.equal(page.workers().length, 1)
    if (!manual) {
      await page.waitForFunction(() => c.getSnapshot().bins?.rows[0]?.available === 17)
    } else {
      assert.deepEqual(requests, [login])
      const before = await page.evaluate(async () => {
        const bins = offer('bins'), tally = offer('tally')
        const forged = await c.send({ ...bins, action: 'tally.clear' }).catch(code)
        const actor = await c.send(bins, { itemId: 'bolt', actor: 'guest' }).catch(code)
        const grants = await c.send(tally, { amount: 7, grants: ['clerk'] }).catch(code)
        const local = await c.send(tally, { amount: 7 })
        const old = await c.send(tally, { amount: 7 }).catch(code)
        const state = c.getSnapshot()
        return [forged, actor, grants, local.rows, old, state.bins.rows, state.tally.actions.map((a) => a.action)]
      })
      assert.deepEqual(before, ['STALE_VIEW', 'UNKNOWN_FIELD', 'UNKNOWN_FIELD', [{ tallyCount: 7 }], 'STALE_VIEW', [], ['tally.add']])
      assert.deepEqual(requests, [login])
      assert.deepEqual(await page.evaluate(async () => {
        const offered = offer('bins')
        const reply = await c.send(offered, { itemId: 'bolt' })
        const stale = await c.send(offered, { itemId: 'bolt' }).catch(code)
        return [reply.rows, stale]
      }), [[{ available: 17 }], 'STALE_VIEW'])
    }
    const state = await page.evaluate(() => c.getSnapshot())
    assert.deepEqual(state.bins.rows, auditor ? [{ itemId: 'bolt', available: 17 }] : [{ available: 17 }])
    if (manual) assert.deepEqual(state.tally.rows, [{ tallyCount: 7 }])
    assert.deepEqual(state.bins.actions.map((a) => a.action), ['bins.read'])
    for (const secret of [token, identity.id, identity.actor]) assert(!JSON.stringify(state).includes(secret))
    assert.deepEqual(requests, [login, read])
    const routes = await page.workers()[0].evaluate(() => performance.getEntriesByType('resource')
      .map(({ name }) => new URL(name).pathname).filter((path) => path.startsWith('/dock/')))
    assert.deepEqual(routes, ['/dock/access', endpoint])
    if (manual) {
      revoke = true
      assert.deepEqual(await page.evaluate(async () => {
        const tally = offer('tally')
        const denial = await c.send(offer('bins'), { itemId: 'bolt' }).catch(code)
        const retained = await c.send(tally, { amount: 2 }).catch(code)
        return [denial, retained, c.getSnapshot(), c.getServerSnapshot()]
      }), ['FORBIDDEN', 'FORBIDDEN', {}, {}])
      assert.deepEqual(requests, [login, read, read])
    }
    await page.evaluate(() => app.close())
    assert.equal(await page.evaluate(() => app.actor),undefined)
    const effects = requests.splice(0).length - 1
    const mixed = []
    if (previous) {
      // Compare the exact bytes served independently of the CLI's reported digest.
      const wasm = '/kit/engine.wasm'
      assert.ok(assets.get(wasm).equals(previous.get(wasm)), 'Mixed controls require identical Wasm')
      // Switch to the other untouched build on the browser's actual Worker script request.
      revoke = false
      for (const [doc, worker] of [[assets, previous], [previous, assets]]) {
        serving = doc
        workerAssets = worker
        await page.goto(origin)
        const outcome = await page.evaluate(async () => {
          const { startKkwari, KkwariError } = await import('/kit/index.mjs')
          return startKkwari().then(() => 'OPEN', (e) => e instanceof KkwariError && e.code)
        })
        assert.ok(serving === worker, 'Missing dedicated Worker request')
        mixed.push([outcome, requests.splice(0)])
      }
    }
    assert.deepEqual(errors, [])
    return { routes, denied, effects, mixed }
  } finally {
    clearTimeout(timeout)
    await browser.close()
    server.closeAllConnections()
    server.close()
  }
}
