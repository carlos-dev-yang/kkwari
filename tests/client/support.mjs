// Exercises the shipped bytes. This harness observes the server's own DB and
// counters. No HTTP interception, injected transport or route mocking.
import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { randomInt } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync, readFileSync, cpSync, readdirSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createInterface } from 'node:readline'
import { spawn } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import { root } from '../../node/paths.mjs'
import { launch } from '../../scripts/browser.mjs'
import { cases, legacy } from './expect.mjs'

export const names = (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')
export const desktop = { width: 1536, height: 1024 }
export const mobile = { width: 390, height: 844 }
export const button = (p, name) => p.getByRole('button', { name, exact: true })
export const click = (p, name) => button(p, name).click()
export const input = (p, name) => p.getByRole('textbox', { name, exact: true })
export const dialog = (p, name) => p.getByRole('dialog', { name, exact: true })
export const amount = (p, total) =>
  p
    .locator('[data-total="' + total + '"]:visible')
    .first()
    .waitFor()
export const metric = (p, key, value) =>
  p
    .locator('[data-metric="' + key + '"][data-value="' + value + '"]:visible')
    .first()
    .waitFor()
export const ready = (p) =>
  p.locator('main[data-revision]:not([data-revision=""])[aria-busy=false]').waitFor()
export const shot = async (p, key) => {
  // Playwright WebKit injects an inline screenshot stylesheet under the app CSP.
  if (!process.env.KKWARI_SCREENSHOTS || p.context().browser().browserType().name() !== 'chromium') return
  mkdirSync(process.env.KKWARI_SCREENSHOTS, { recursive: true })
  await p.screenshot({
    path: join(process.env.KKWARI_SCREENSHOTS, key + '.png'),
    fullPage: !(await p.locator('dialog[open]').count()),
    caret: 'initial',
  })
}
export async function until(f, reason, timeout = 5800) {
  const start = performance.now()
  while (!(await f())) {
    if (performance.now() - start > timeout) throw Error('Not observed: ' + reason)
    await wait(12)
  }
}
export function count(rows) {
  return { http: rows.filter((x) => x.kind !== 'WS').length, ws: rows.filter((x) => x.kind === 'WS').length }
}
// A process restart must reuse every origin. All other tests bind port
// zero independently. Never borrow a port from a running demonstration.
async function vacantPorts() {
  for (let attempts = 0; attempts < 40; attempts++) {
    const base = randomInt(20000, 48000)
    const sockets = []
    try {
      for (let i = 0; i < 5; i++) {
        const s = createServer()
        s.listen(base + i, '127.0.0.1')
        await once(s, 'listening')
        sockets.push(s)
      }
      return base
    } catch (e) {
      if (e.code !== 'EADDRINUSE') throw e
    } finally {
      await Promise.all(sockets.map((s) => new Promise((resolve) => s.close(resolve))))
    }
  }
  throw Error('No free port range')
}
export async function site({ port = 0, prepare, runner, restart = false, assets = root + 'dist/client' } = {}) {
  if (restart) port = await vacantPorts()
  const dir = mkdtempSync(join(tmpdir(), 'kkwari-static-'))
  const db = () => JSON.parse(readFileSync(join(dir, 'store.json')))
  const gallery = () => JSON.parse(readFileSync(join(dir, 'store.json.gallery')))
  let child,
    done,
    origins,
    auditFile,
    previous = [],
    series = 0
  function logs() {
    const body = readFileSync(join(dir, auditFile), 'utf8')
    return previous.concat(
      body
        .split('\n')
        .slice(0, -1)
        .map((line) => JSON.parse(line)),
    )
  }
  async function start({ freeFromKrw, feeKrw } = {}) {
    if (auditFile) previous = logs()
    auditFile = 'http-' + ++series + '.jsonl'
    const args = [
      '-site',
      'site',
      '-db',
      'store.json',
      '-port',
      String(port),
      '-managed',
      '-audit',
      auditFile,
    ]
    if (freeFromKrw !== undefined) args.push('-free-from-krw', String(freeFromKrw))
    if (feeKrw !== undefined) args.push('-fee-krw', String(feeKrw))
    child = spawn('./folio', args, {
      cwd: dir,
      stdio: ['pipe', 'pipe', 'inherit'],
      env: { HOME: dir, PATH: '' },
    })
    done = once(child, 'exit')
    child.stdin.on('error', () => {})
    let timer
    const lines = createInterface({ input: child.stdout })
    try {
      const [hello] = await Promise.race([
        once(lines, 'line'),
        done.then(() => {
          throw Error('Go startup failed')
        }),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error('Go timeout')), 10000)
        }),
      ])
      const result = JSON.parse(hello)
      assert.deepEqual(Object.keys(result), ['origins'])
      if (origins) assert.deepEqual(result.origins, origins)
      origins = result.origins
    } finally {
      clearTimeout(timer)
      lines.close()
    }
  }
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode) return
    child.kill('SIGCONT')
    child.stdin.end()
    const timer = setTimeout(() => child.kill('SIGTERM'), 4200)
    try {
      await done
    } finally {
      clearTimeout(timer)
    }
  }
  async function close() {
    try {
      await stop()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
  try {
    cpSync(join(assets, 'site'), join(dir, 'site'), { recursive: true })
    cpSync(runner ?? join(assets, 'folio'), join(dir, 'folio'))
    const files = readdirSync(dir).sort()
    assert.deepEqual(files, ['folio', 'site'])
    prepare?.(dir)
    await start()
    return {
      dir,
      origins,
      db,
      gallery,
      logs,
      files,
      stop,
      start,
      close,
      pid: () => child.pid,
      signal: (s) => child.kill(s),
    }
  } catch (e) {
    await close()
    throw e
  }
}

// Deliberate disconnects and HTTP refusals can be logged by the browser
// itself. Never suppress application errors or warnings in a fault case.
function expectedFault(message, faults = []) {
  const text = message.text()
  if (
    faults.includes('renderer') &&
    /Content[- ]Security[- ]Policy/i.test(text) &&
    /(?:http|ws):\/\/127\.0\.0\.1:\d+\/v1\/(?:feed|posts|live\/socket|changes\/stream)\b/.test(text)
  )
    return 'blocked-renderer-connection'
  if (
    faults.includes('renderer') &&
    /^http:\/\/127\.0\.0\.1:\d+\/assets\/renderer-probe\.js$/.test(message.location().url)
  ) {
    if (/Content-Security-Policy: .*blocked WebAssembly \(script-src\)/.test(text))
      return 'blocked-renderer-wasm'
    if (
      /Firefox can[’']t establish a connection to the server at http:\/\/127\.0\.0\.1:\d+\/v1\/changes\/stream\./.test(
        text,
      )
    )
      return 'blocked-renderer-sse'
  }
  if (message.type() !== 'error') return false
  const where = message.location().url
  if (
    faults.includes('socket') &&
    /^WebSocket connection to ['"]ws:\/\/127\.0\.0\.1:\d+\/v1\/(?:changes|gallery|live)\/socket[^'"]*['"] failed/.test(
      text,
    )
  )
    return true
  // With the server frozen beyond the real watchdog, Firefox reports
  // the client-closed link as a load interruption on the worker script.
  if (
    faults.includes('frozen') &&
    /^http:\/\/127\.0\.0\.1:\d+\/assets\/worker\.js$/.test(where) &&
    /^\[JavaScript Error: "The connection to ws:\/\/127\.0\.0\.1:\d+\/v1\/(?:gallery|changes)\/socket was interrupted while the page was loading\." \{file: /.test(
      text,
    )
  )
    return 'closed-idle-socket'
  if (!/^Failed to load resource: /.test(text)) return false
  if (faults.includes('offline')) {
    if (
      /Connection terminated unexpectedly$/.test(text) &&
      /\/v1\/(changes|live|gallery)\/stream\b/.test(where)
    )
      return true
    if (/Could not connect to 127\.0\.0\.1: Connection refused$/.test(text) && where.endsWith('/v1/session'))
      return true
  }
  if (
    faults.includes('reset') &&
    /ERR_CONNECTION_RESET|connection was lost|network connection was lost|ERR_CONNECTION_CLOSED/i.test(text)
  )
    return /\/v1\//.test(where)
  if (faults.includes('offline') && /ERR_CONNECTION_REFUSED|could not connect to the server/i.test(text))
    return /\/v1\//.test(where)
  const code = /status of (\d+)/.exec(text)?.[1]
  // These statuses are asserted by the history test before treating WebKit's
  // matching resource diagnostics as expected. Other suites remain strict.
  if (faults.includes('history')) {
    if (code === '409' && /\/v1\/orders\?cursor=[0-9a-f]{32}_F\d+_\d+$/.test(where))
      return 'stale-order-range'
    if (code === '401' && /\/v1\/(?:orders|store)$/.test(where)) return 'revoked-order-access'
  }
  if (code === '401')
    return (faults.includes('denied') && where.endsWith('/v1/posts')) ||
      (faults.includes('cart-denied') && where.endsWith('/v1/cart'))
  if (code === '503') return faults.includes('save') && where.endsWith('/v1/cart')
  if (code === '404')
    return (
      (faults.includes('save') && /\/v1\/store\/operations\//.test(where)) ||
      (faults.includes('missing') && /\/engine\/.*\.wasm$/.test(where))
    )
  return false
}

export async function browserTest(name, check, options = {}) {
  const app = await site(options)
  let browser, context
  const issues = [],
    expectedEvents = [],
    pages = []
  try {
    browser = await launch(name)
    context = await browser.newContext({ viewport: desktop, locale: 'ko-KR' })
    context.setDefaultTimeout(8500)
    const origins = Object.values(app.origins)
    context.on('request', (r) => {
      const u = new URL(r.url())
      if (
        ['http:', 'https:'].includes(u.protocol) &&
        (!origins.includes(u.origin) || legacy.test(u.pathname))
      )
        issues.push('unexpected route ' + u.pathname)
    })
    const create = async (actor, path, viewport = desktop) => {
      const p = await context.newPage()
      const key = path.split('?')[0]
      const stats = { key, actor, workers: 0 }
      pages.push(stats)
      p.on('pageerror', (e) => issues.push(key + ' ' + e.message.slice(0, 160)))
      p.on('console', (m) => {
        if (!['error', 'warning'].includes(m.type())) return
        const expected = expectedFault(m, options.faults)
        if (expected)
          expectedEvents.push({ key, reason: expected === true ? 'injected-network-fault' : expected })
        else
          issues.push(
            key +
              ' ' +
              m.text().slice(0, 155) +
              ' ' +
              m
                .location()
                .url.replace(/\/operations\/.+$/, '/operations/:id')
                .slice(0, 96),
          )
      })
      p.on('worker', () => stats.workers++)
      await p.setViewportSize(viewport)
      await p.goto(app.origins[actor] + '/' + path)
      if (options.custom?.key === key) {
        await options.custom.ready(p, stats)
        return p
      }
      const selector = {
        shop: 'main[data-revision] .cart',
        live: 'main[data-revision] [data-metric]',
        feed: 'main[data-revision] .feed-head',
        room: '[data-part="shop"] [data-total]',
        shared: '#equal[data-match=true]',
        vote: '#stage [data-sku=blue]',
        host: '#stage [data-sku=blue]',
        wall: '#stage [data-sku=blue]',
      }[key]
      try {
        await p.locator(selector).first().waitFor({ state: 'attached' })
        if (key === 'room') await p.locator('[data-part="live"] [data-metric]').first().waitFor()
        const record = await p.evaluate(() => ({
          engine: document.body.dataset.engine,
          runtime: document.body.dataset.runtime,
          modules: document.body.dataset.modules?.split(',').sort(),
          compiled: performance
            .getEntriesByType('mark')
            .filter((x) => x.name.startsWith('kkwari.compile.'))
            .map((x) => x.detail.id)
            .sort(),
        }))
        assert.equal(record.runtime, 'worker')
        assert.match(record.engine, /^[0-9a-f-]{36}$/)
        assert.deepEqual(record.modules, cases[key])
        assert.deepEqual(record.compiled, cases[key])
        stats.modules = record.modules
      } catch (e) {
        console.error(
          name,
          path,
          issues,
          (await p.locator('body').innerText()).slice(0, 254),
          app
            .logs()
            .slice(-8)
            .map((x) => x.path),
        )
        throw e
      }
      return p
    }
    const result = await check({ ...app, name, context, create, issues })
    assert.deepEqual(issues, [])
    assert.deepEqual(
      app
        .logs()
        .filter((x) => legacy.test(x.path))
        .map((x) => x.path)
        .sort(),
      options.probeRoutes ?? [],
    )
    assert.ok(pages.every((p) => p.workers === (options.documentLoads ?? 1)))
    return { name, version: browser.version(), contents: app.files, pages, issues, expectedEvents, ...result }
  } finally {
    await context?.close()
    await browser?.close()
    await app.close()
  }
}
export async function suite(run, options) {
  const results = []
  for (const name of names) {
    const r = await browserTest(name, run, options)
    console.error(name, 'passed', r.pages.length, 'pages', Object.keys(r).slice(5).join(' '))
    results.push(r)
  }
  console.log(JSON.stringify({ ok: true, results }, null, 2))
}
