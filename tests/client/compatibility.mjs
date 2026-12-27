// Only these disposable contexts lose an API. Compare real Go requests and
// both stores even when the screen fails after the session GET. To isolate
// one case after npm run build, run this file with document.MessageChannel.
import assert from 'node:assert/strict'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch } from '../../scripts/browser.mjs'
import { button, names, site, until } from './support.mjs'
import { gate } from './network.mjs'

const session = ['/v1/session']
const shop = ['/v1/changes/socket', '/v1/session', '/v1/store']
const sse = ['/v1/changes/stream', '/v1/session', '/v1/store']
const unsupportedDocument = /브라우저에.*필요한 기능/
const unsupportedWorker = /Worker에.*필요한 기능/
const common = [
  'AbortController',
  'TextEncoder',
  'structuredClone',
  'String.prototype.isWellFormed',
  'queueMicrotask',
]
const requiredWorker = [
  ...common,
  'crypto.randomUUID',
  'fetch',
  'WebAssembly',
  'WebAssembly.Instance',
  'WebAssembly.compileStreaming',
  'AbortSignal.timeout',
  'AbortSignal.prototype.throwIfAborted',
  'TextDecoder',
]
const cases = [
  { key: 'ordinary', apis: shop },
  { key: 'document.Promise.withResolvers', absent: 'Promise.withResolvers', apis: shop },
  { key: 'worker.Promise.withResolvers', worker: 'Promise.withResolvers', apis: shop },
  { key: 'worker.AbortSignal.any', worker: 'AbortSignal.any', apis: shop },
  { key: 'WebView 113', absent: 'legacy', worker: 'legacy', apis: shop },
  { key: 'WebView 113 SSE', path: '/shop?transport=sse', absent: 'legacy', worker: 'legacy', apis: sse },
  ...[...common, 'MessageChannel', 'Worker'].map((absent) => ({
    key: 'document.' + absent,
    absent,
    failure: unsupportedDocument,
    apis: [],
  })),
  ...requiredWorker.map((worker) => ({
    key: 'worker.' + worker,
    worker,
    failure: unsupportedWorker,
    apis: [],
  })),
  { key: 'worker.WebSocket', worker: 'WebSocket', failure: unsupportedWorker, apis: session },
  { key: 'shared', worker: 'WebSocket', path: '/shared', failure: unsupportedWorker, apis: session },
  {
    key: 'worker.EventSource',
    worker: 'EventSource',
    path: '/shop?transport=sse',
    failure: unsupportedWorker,
    apis: session,
  },
  { key: 'unused EventSource', worker: 'EventSource', apis: shop },
  { key: 'unused WebSocket', worker: 'WebSocket', path: '/shop?transport=sse', apis: sse },
  {
    key: 'unavailable switch',
    worker: 'EventSource',
    path: '/shared',
    apis: ['/v1/gallery/socket', '/v1/session'],
  },
  { key: 'unused MessageChannel', worker: 'MessageChannel', apis: shop },
  { key: 'unused document APIs', apis: shop },
  { key: 'no cache', worker: 'caches', apis: shop },
  { key: 'no cache digest', worker: 'crypto.subtle', apis: shop },
  { key: 'denied cache', worker: 'deny', apis: shop },
  { key: 'stalled cache', worker: 'stall', apis: shop },
  { key: 'quota', worker: 'quota', apis: shop },
  { key: 'failed compilation', worker: 'compile', failure: /업무 모듈/, apis: session },
  { key: 'blocked constructor', failure: /Worker를 시작/, apis: [] },
  { key: 'blocked resolver', failure: /Worker를 시작/, apis: [] },
  { key: 'lost Worker script', failure: /Worker를 시작/, apis: [] },
  { key: 'blocked handshake', failure: /Worker를 시작/, apis: [] },
  { key: 'silent Worker', worker: 'silent', failure: /시간/, apis: [] },
  { key: 'blocked channel', failure: /화면을 열 수 없습니다/, apis: session },
  { key: 'blocked transfer', failure: /Worker를 시작/, apis: session },
  { key: 'blocked encoder', failure: /Worker를 시작/, apis: session },
  { key: 'denied session', failure: /접근 권한/, apis: session },
  { key: 'denial during cache lookup', worker: 'lateCache', failure: /접근 권한/, apis: session },
  { key: 'lost session', failure: /서버에 연결/, apis: session },
  { key: 'late session', failure: /시간/, apis: session },
  { key: 'missing screen', failure: /화면을 열/, apis: session },
  { key: 'late screen', failure: /시간/, apis: session },
  {
    key: 'silent feed',
    path: '/room',
    failure: /시간/,
    apis: ['/v1/changes/socket', '/v1/live/stream', '/v1/session', '/v1/store'],
  },
]

// Run in the selected realm before its first application module. Leave
// session data, business responses and network transports unmodified.
function damage(path) {
  if (path === 'legacy') {
    Object.defineProperty(Promise, 'withResolvers', { value: undefined })
    return Object.defineProperty(AbortSignal, 'any', { value: undefined })
  }
  if (path === 'lateCache') {
    // Keep all module reads behind a cache lookup until Go has denied
    // this session. No subsequent byte fetch or instantiation is valid.
    const checked = Promise.withResolvers()
    const request = self.fetch.bind(self)
    self.fetch = async (...args) => {
      const reply = await request(...args)
      if (reply.status === 401) setTimeout(checked.resolve, 40)
      return reply
    }
    return Object.defineProperty(globalThis, 'caches', { value: { open: () => checked.promise } })
  }
  if (path === 'silent')
    return self.addEventListener('message', (event) => event.stopImmediatePropagation(), { once: true })
  if (path === 'compile') {
    WebAssembly.compileStreaming = async () => {
      throw Error('compile')
    }
    return
  }
  if (path === 'deny')
    return Object.defineProperty(globalThis, 'caches', {
      get() {
        throw Error('denied')
      },
    })
  if (path === 'stall' || path === 'quota') {
    const pool = {
      async match() {},
      put() {
        throw Error('quota')
      },
    }
    const open = async () => path === 'stall' ? new Promise(() => {}) : pool
    return Object.defineProperty(globalThis, 'caches', { value: { open } })
  }
  const parts = path.split('.')
  const name = parts.pop()
  const scope = parts.reduce((o, k) => o[k], globalThis)
  Object.defineProperty(scope, name, { value: undefined })
}

const inject = (fn, arg) => '(' + fn + ')(' + JSON.stringify(arg) + ');\n'

// Count document-to-Worker messages independently of the application's
// own diagnostics. No extra capability negotiation on a healthy start.
function observe(key) {
  const counts = { created: 0, handshakes: 0, transfers: 0, terminated: 0, ports: 0 }
  globalThis.startup = counts
  if (key === 'unused document APIs')
    for (const name of ['WebAssembly', 'fetch', 'WebSocket', 'EventSource'])
      Object.defineProperty(globalThis, name, { value: undefined })
  if (key === 'blocked resolver')
    Promise.withResolvers = () => {
      throw Error('resolver initialization failed')
    }
  if (key === 'blocked encoder')
    globalThis.TextEncoder = class {
      constructor() {
        throw Error('encoder initialization failed')
      }
    }
  // React also uses MessageChannel. Count only channels handed to the Worker.
  const peers = new WeakMap()
  globalThis.MessageChannel = class extends MessageChannel {
    constructor() {
      if (key === 'blocked channel') throw Error('channel initialization failed')
      super()
      peers.set(this.port2, this.port1)
    }
  }
  globalThis.Worker = class extends Worker {
    constructor(...args) {
      if (key === 'blocked constructor') throw new DOMException('blocked', 'SecurityError')
      super(...args)
      counts.created++
    }
    postMessage(data, ports) {
      if (!ports) counts.handshakes++
      else {
        counts.transfers++
        const peer = peers.get(ports[0])
        const close = peer.close.bind(peer)
        counts.ports++
        peer.close = () => {
          counts.ports--
          close()
        }
        if (key === 'silent feed' && data.key === 'feed') {
          globalThis.delayedPort = ports[0]
          return
        }
      }
      if (key === (ports ? 'blocked transfer' : 'blocked handshake'))
        throw new DOMException('blocked', 'DataCloneError')
      super.postMessage(data, ports)
    }
    terminate() {
      counts.terminated++
      super.terminate()
    }
  }
}

async function exercise(browser, { key, absent, worker, failure, apis, path = '/shop' }) {
  const context = await browser.newContext({ locale: 'ko-KR' })
  const page = await context.newPage()
  // Serve the same CSP and same-origin Worker URL through Go. Fulfilling
  // worker.js via browser routing can itself disrupt a real socket.
  const go = await site({
    prepare(dir) {
      if (!worker) return
      const file = join(dir, 'site/assets/worker.js')
      writeFileSync(file, inject(damage, worker) + readFileSync(file, 'utf8'))
      rmSync(file + '.gz')
    },
  })
  const before = [go.db(), go.gallery()]
  const errors = []
  let workers = 0,
    held
  page.on('worker', () => workers++)
  page.on('pageerror', (e) => errors.push(e.message))
  const requests = () => go.logs().filter((r) => r.path.startsWith('/v1/'))
  try {
    await page.addInitScript({ content: inject(observe, key) + (absent ? inject(damage, absent) : '') })
    if (key === 'lost Worker script')
      await page.route('**/assets/worker.js', (r) => r.abort('connectionreset'))
    if (key === 'denied session' || key === 'denial during cache lookup')
      await page.route('**/v1/session', (r) =>
        r.continue({ headers: { ...r.request().headers(), authorization: 'invalid-demo-header' } }),
      )
    if (key === 'missing screen') await page.route('**/assets/shop-*.js', (r) => r.abort())
    let loaded = false
    if (key === 'late screen') {
      page.on('requestfinished', (r) => {
        if (/\/assets\/shop-[^/]+\.js$/.test(r.url())) loaded = true
      })
      held = await gate(page, '**/assets/shop-*.js')
    }
    if (key === 'lost session' || key === 'late session')
      held = await gate(page, '**/v1/session', { drop: key === 'lost session', mayCancel: true })
    const url = go.origins.seoyun + path
    const elapsed = performance.now()
    await page.goto(url, { waitUntil: 'domcontentloaded' })
    assert.equal(page.url(), url)
    const titles = { '/room': /라이브 룸/, '/shared': /하나의 투표/ }
    assert.match(await page.title(), titles[path] ?? /프린트 스토어/)
    await held?.captured()
    const slow = key === 'late screen' || key === 'silent feed' || key === 'silent Worker'
    const shown = page.locator('.rt-closed, main[data-revision] [data-total], #equal[data-match=true]').first()
    await shown.waitFor({ timeout: slow ? 19000 : 8000 })
    await held?.release()
    // Observe the late response itself, then give a stale handler a chance
    // to repaint. A tab-wide idle event says nothing about that response.
    if (key === 'late screen') await until(() => loaded, 'late screen chunk finished')
    if (key === 'silent feed')
      await page.evaluate(() => {
        delayedPort.postMessage({ failure: 'FORBIDDEN' })
        delayedPort.close()
      })
    if (held || slow)
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    const stats = await page.evaluate(() => startup)
    if (failure) {
      if (key === 'silent feed') assert.equal(stats.transfers, 3)
      await until(() => page.workers().length === 0, key + ' leaked a Worker', 1400)
      assert.match(await page.locator('body').innerText(), failure)
      assert.equal(await button(page, '다시 연결').count(), 1)
      assert.equal(await page.evaluate(() => document.activeElement.textContent), '다시 연결')
      const privateUI = '#app, [data-total], .checkout, .add, [data-gallery], [data-engine]'
      assert.equal(await page.locator(privateUI).count(), 0)
      const runtime = await page.locator('body').getAttribute('data-runtime')
      assert.equal(runtime, /^(denied session|denial during cache lookup)$/.test(key) ? 'revoked' : 'closed')
      if (key === 'denial during cache lookup') assert.ok(!go.logs().some((r) => r.path.endsWith('.wasm')))
      const created = absent || key === 'blocked constructor' ? 0 : 1
      assert.equal(stats.created, created)
      assert.equal(stats.terminated, created)
      assert.equal(stats.ports, 0)
      if (!apis.length) assert.equal(go.logs().filter((r) => r.path.endsWith('.wasm')).length, 0)
    } else {
      if (path === '/shared') {
        const live = page.workers()[0]
        const chooser = page.locator('#via')
        assert.equal(await chooser.inputValue(), 'ws')
        await chooser.selectOption('sse')
        await page.locator('#link-status:not([hidden])').waitFor({ timeout: 3000 })
        assert.equal(await chooser.inputValue(), 'ws')
        assert.equal(await page.locator('#equal').getAttribute('data-match'), 'true')
        assert.equal(page.workers()[0], live)
        assert.equal(await page.evaluate(() => startup.ports), 1)
      } else {
        await button(page, '블루 가든 담기').waitFor({ timeout: 1500 })
        assert.ok(await page.locator('[data-total="0"]').count())
      }
      assert.equal(workers, 1)
      assert.equal(page.workers().length, 1)
      assert.deepEqual(stats, { created: 1, handshakes: 1, transfers: 1, terminated: 0, ports: 1 })
      assert.equal(go.logs().filter((r) => r.path.endsWith('.wasm')).length, 1)
    }
    const ms = Math.round(performance.now() - elapsed)
    const result = { key, ...stats, active: page.workers().length, api: requests().map((r) => r.path), ms }
    assert.deepEqual(result.api.toSorted(), apis)
    if (key === 'lost session') {
      await button(page, '다시 연결').click()
      await button(page, '블루 가든 담기').waitFor({ timeout: 4000 })
      result.retry = requests().slice(result.api.length).map((r) => r.path)
      assert.deepEqual(result.retry.toSorted(), shop)
      assert.equal(workers, 2)
      assert.equal(page.workers().length, 1)
    }
    assert.deepEqual(errors, [])
    assert.deepEqual(go.logs().filter((r) => r.kind !== 'GET'), [])
    assert.deepEqual([go.db(), go.gallery()], before)
    return result
  } catch (e) {
    console.error(key, {
      errors,
      workers,
      active: page.workers().length,
      text: (await page.locator('body').innerText()).slice(0, 100),
      requests: requests().map((r) => r.path),
    })
    throw e
  } finally {
    try {
      await held?.release()
    } finally {
      await Promise.all([context.close(), go.close()])
    }
  }
}

const results = []
const selected = process.argv.slice(2)
for (const key of selected) assert.ok(cases.some((item) => item.key === key), 'Unknown startup case ' + key)
for (const name of names) {
  const pages = []
  let browser
  try {
    browser = await launch(name)
    for (const item of cases)
      if (!selected.length || selected.includes(item.key)) pages.push(await exercise(browser, item))
    results.push({ name, version: browser.version(), pages, writes: 0 })
    console.error(name, pages.length, 'startup cases passed')
  } finally {
    await browser?.close()
  }
}
console.log(JSON.stringify({ ok: true, results }))
