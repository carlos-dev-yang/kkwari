// node packages/kkwari/test/sdk-browser.mjs /path/to/project/dist/kkwari [meter-only/dist/kkwari]
// Test the exact build output of "new meter" and "new stock --api" over
// loopback. No imports of the package sources or intercepted browser APIs.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { launch } from '../../../scripts/browser.mjs'
import { exerciseFlows } from './flows-browser.mjs'

let root = process.argv[2]
assert.ok(root, 'Pass the path to dist/kkwari')
const requests = [], errors = []
let downloads = 0, missing = false, mismatch = false, redirected = false, respond
const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost')
  if (pathname === '/' || pathname === '/away') {
    res.setHeader('content-type', 'text/html')
    return res.end('<!doctype html><link rel="icon" href="data:,">')
  }
  if (pathname === '/api/effect') {
    let body = ''
    for await (const chunk of req) body += chunk
    requests.push([req.method, req.headers['content-type'], JSON.parse(body)])
    return respond(res)
  }
  if (pathname === '/redirect') redirected = true
  if (/^\/nested\/(runtime\/|adapters\/)?[\w-]+\.(mjs|wasm)$/.test(pathname)) {
    const wasm = pathname.endsWith('.wasm')
    if (wasm) downloads++
    if (!wasm || !missing) {
      try {
        const bytes = readFileSync(join(root, pathname.slice('/nested/'.length)))
        res.setHeader('content-type', wasm ? 'application/wasm' : 'text/javascript')
        // Appending an empty custom section still leaves a valid Wasm file.
        return res.end(wasm && mismatch ? Buffer.concat([bytes, Buffer.from([0, 1, 0])]) : bytes)
      } catch {}
    }
  }
  res.writeHead(404).end()
})
// The headless shell disables the back/forward cache even without the flag.
const browser = await launch('chromium', {
  channel: 'chromium',
  ignoreDefaultArgs: ['--disable-back-forward-cache'],
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const origin = 'http://127.0.0.1:' + server.address().port
const good = '{"kind":"fact","api":1,"data":{"itemId":"ink","available":42}}'

function holdRequest() {
  const incoming = Promise.withResolvers()
  respond = (res) => incoming.resolve(res)
  return async () => {
    const timer = setTimeout(() => incoming.reject(new Error('Missing effect request')), 5000)
    try {
      return await incoming.promise
    } finally {
      clearTimeout(timer)
    }
  }
}

async function open() {
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(origin)
  const before = downloads
  const info = await page.evaluate(async () => {
    const { startKkwari, KkwariError } = await import('/nested/index.mjs')
    const alias = await import('/nested/index.mjs?copy')
    const options = { endpoint: '/api/effect' }
    globalThis.code = (e) => e instanceof KkwariError ? e.code : String(e)
    globalThis.restart = () => alias.startKkwari(options).catch(code)
    const invalid = await startKkwari().catch(code)
    const opening = startKkwari(options)
    const duplicate = await restart()
    globalThis.app = await opening
    globalThis.c = app.controller
    globalThis.offer = (slot) => c.getSnapshot()[slot].actions[0]
    globalThis.read = () => c.send(offer('stock'), { itemId: 'ink' })
    return [invalid, duplicate, Object.keys(app).sort(), Object.keys(c.getSnapshot()).sort(),
      c.getSnapshot().meter.lang, offer('meter').action, offer('stock').action]
  })
  assert.deepEqual(info, ['INVALID_INPUT', 'DUPLICATE_OWNER', ['close', 'confirmed', 'controller', 'flows'], ['meter', 'stock'],
    'en', 'meter.add', 'stock.read'])
  assert.equal(page.workers().length, 1)
  assert.equal(downloads - before, 1)
  return page
}

try {
  const cached = await open()
  const before = downloads
  await cached.evaluate(async () => {
    await c.send(offer('meter'), { amount: 11 })
    globalThis.frame = c.getSnapshot()
    globalThis.totals = []
    globalThis.detach = c.select((f) => f.meter?.rows[0]?.meterCount).watch((n) => totals.push(n))
    globalThis.transitions = []
    for (const type of ['pagehide', 'pageshow'])
      addEventListener(type, (e) => transitions.push([type, e.persisted]))
  })
  await cached.goto(origin + '/away')
  await cached.goBack({ waitUntil: 'commit' })
  await cached.waitForFunction(() => globalThis.transitions?.length === 2)
  assert.deepEqual(await cached.evaluate(async () => [
    transitions, c.getSnapshot() === frame, c.getSnapshot().meter?.rows, await restart(),
  ]), [[['pagehide', true], ['pageshow', true]], true, [{ meterCount: 11 }], 'DUPLICATE_OWNER'])
  assert.deepEqual(await cached.evaluate(async () => {
    const receipt = await c.send(offer('meter'), { amount: 5 })
    detach()
    dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))
    return [receipt.rows, totals, c.getSnapshot(), await restart()]
  }), [[{ meterCount: 16 }], [11, 16], {}, 'DUPLICATE_OWNER'])
  assert.equal(downloads, before)
  assert.equal(requests.length, 0)
  await cached.close()

  const page = await open()
  await exerciseFlows(page)
  assert.equal(requests.length, 0)
  // JavaScript and type-erased inputs must reach the Rust validator before
  // any HTTP request. Reuse the same offer after each rejected submission.
  respond = (res) => res.end(good)
  assert.deepEqual(await page.evaluate(async () => {
    const { KkwariError } = await import('/nested/index.mjs')
    const read = offer('stock')
    const mixed = { itemId: 'ink', amount: 2 }
    const duplicate = new FormData()
    duplicate.append('itemId', 'ink')
    duplicate.append('itemId', 'ink')
    const failures = []
    for (const input of [mixed, { itemId: 'bad id' }, duplicate]) {
      failures.push(await c.send(read, input).catch((e) => [e instanceof KkwariError, e.code, e.path]))
    }
    return failures
  }), [
    [true, 'UNKNOWN_FIELD', '$.input.amount'],
    [true, 'INVALID_FORMAT', '$.input.itemId'],
    [true, 'DUPLICATE_KEY', '$.input.itemId'],
  ])
  assert.equal(requests.length, 0)
  const receive = holdRequest()
  await page.evaluate(() => {
    const off = c.watch(() => {})
    globalThis.previous = offer('stock')
    globalThis.pending = read().catch(code)
    off()
  })
  const delayed = await receive()
  await page.waitForFunction(() => c.getSnapshot().stock.busy)
  const local = await page.evaluate(async () => {
    const same = await c.send(previous, { itemId: 'ink' }).catch((e) => [code(e), e.path])
    const add = offer('meter')
    const receipt = await c.send(add, { amount: 9999 })
    const stale = await c.send(add, { amount: 1 }).catch(code)
    const historical = await c.send(receipt.actions[0], { amount: 1 }).catch(code)
    const last = offer('meter')
    const over = await c.send(last, { amount: 2 }).catch(code)
    await c.send(last, { amount: 1 })
    return [same, receipt.rows, c.getSnapshot().stock.busy, stale, historical, over,
      c.getSnapshot().meter.actions.map(a => a.action)]
  })
  assert.deepEqual(local, [['BUSY', undefined], [{ meterCount: 9999 }], true,
    'STALE_VIEW', 'STALE_VIEW', 'INVALID_INPUT', ['meter.clear']])
  assert.equal(requests.length, 1)
  delayed.end(good)
  assert.deepEqual(await page.evaluate(async () => {
    const receipt = await pending
    let latest
    const off = c.watch((frame) => { latest = frame })
    off()
    return [c.isCurrent(receipt), latest.stock.rows, latest.meter.rows, Object.isFrozen(latest.stock.rows[0])]
  }), [true, [{ itemId: 'ink', available: 42 }], [{ meterCount: 10000 }], true])
  assert.equal(await page.workers()[0].evaluate(() => performance.getEntriesByName(location.origin + '/api/effect').length), 1)
  for (const [status, body, expected] of [
    [200, good.replace('42', '1,"available":42'), 'INVALID_RESPONSE'],
    [200, good.replace('ink', 'other'), 'INVALID_RESPONSE'],
    [503, '', 'TRANSPORT'],
    [307, '', 'TRANSPORT'],
  ]) {
    respond = (res) => res.writeHead(status, { location: '/redirect' }).end(body)
    assert.deepEqual(await page.evaluate(async () => {
      const receipt = await read()
      return [receipt.code, receipt.rows, c.isCurrent(receipt)]
    }), [expected, [], true])
  }
  assert.equal(redirected, false)
  assert.equal(requests.length, 5)
  await page.evaluate(() => app.close())
  await page.close()

  for (const status of [401, 403, 200, 0]) {
    const p = await open()
    const count = requests.length
    const receive = holdRequest()
    const workerClosed = p.workers()[0].waitForEvent('close', { timeout: 5000 })
    await p.evaluate(async () => {
      await c.send(offer('meter'), { amount: 9 })
      const retained = offer('stock')
      c.watch((frame) => {
        if (frame.meter) return
        globalThis.terminal = [c.getSnapshot(), c.getServerSnapshot()]
        globalThis.retry = c.send(retained, { itemId: 'ink' }).catch(code)
      })
      globalThis.pending = read().catch(code)
    })
    const response = await receive()
    // Even if the browser suspends the page during an outstanding request,
    // losing authority or explicitly closing must still retire both tasks.
    await p.evaluate(() => {
      dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
    })
    if (status === 200) response.end('{"kind":"failure","code":"FORBIDDEN"}')
    else if (status) response.writeHead(status).end(good)
    else {
      await p.evaluate(() => Promise.all([app.close(), app.close()]))
      response.end(good)
    }
    const reason = status ? 'FORBIDDEN' : 'CLOSED'
    assert.deepEqual(await p.evaluate(async () => [
      await pending, terminal, await retry, c.getSnapshot(), await restart(),
    ]), [reason, [{}, {}], reason, {}, 'DUPLICATE_OWNER'])
    await workerClosed
    assert.equal(requests.length - count, 1)
    await p.close()
  }
  for (const request of requests)
    assert.deepEqual(request, ['POST', 'application/json', { action: 'stock.read', input: { itemId: 'ink' } }])
  for (const reason of ['WASM_UNAVAILABLE', 'INCOMPATIBLE']) {
    missing = reason === 'WASM_UNAVAILABLE'
    mismatch = !missing
    const broken = await browser.newPage()
    await broken.goto(origin)
    const closed = broken.waitForEvent('worker', { timeout: 5000 })
      .then((worker) => worker.waitForEvent('close', { timeout: 5000 }))
    assert.deepEqual(await broken.evaluate(async () => {
      const { startKkwari } = await import('/nested/index.mjs')
      const run = () => startKkwari({ endpoint: '/api/effect' }).catch((e) => e.code)
      return [await run(), await run()]
    }), [reason, 'DUPLICATE_OWNER'])
    await closed
    await broken.close()
  }
  if (process.argv[3]) {
    root = process.argv[3]
    mismatch = missing = false
    for (const lang of ['en', 'ko']) {
      const p = await browser.newPage()
      await p.goto(origin)
      const result = await p.evaluate(async (lang) => {
        const { startKkwari } = await import('/nested/index.mjs')
        const app = await (lang === 'en' ? startKkwari() : startKkwari({ lang }))
        const c = app.controller
        const first = c.getSnapshot()
        const receipt = await c.send(first.meter.actions[0], { amount: 7 })
        await app.close()
        return [Object.keys(first), receipt.lang, receipt.columns[0].label, receipt.rows, c.getSnapshot()]
      }, lang)
      assert.deepEqual(result, [['meter'], lang, lang === 'en' ? 'Total' : '합계', [{ meterCount: 7 }], {}])
      await p.close()
    }
    assert.equal(requests.length, 9)
  }
  assert.deepEqual(errors, [])
  console.log('installed SDK Chromium passed', { downloads, requests: requests.length })
} finally {
  await browser.close()
  server.closeAllConnections()
  server.close()
}
