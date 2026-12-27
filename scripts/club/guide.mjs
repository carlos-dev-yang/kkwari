// The installed example must render 0 → 31000 → 56000 from another client's
// changes, review only the current quote, never order, and clear on logout.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { launch } from '../browser.mjs'
import { block } from '../framework/guides.mjs'
import { deployment } from './launch.mjs'
import { openProbe, until } from './probe.mjs'

assert.equal(process.argv.length, 3, 'Usage: node scripts/club/guide.mjs <installed app>')
const app = resolve(process.argv[2])
const read = (file) => readFileSync(join(app, file), 'utf8')

async function examples() {
  // Decode the printed JSON with the installed Rust guard, including
  // duplicate keys and numbers that JSON.parse alone would normalize.
  const kit = join(app, 'dist/kkwari')
  const { wasmCore } = await import(pathToFileURL(join(kit, 'runtime/wasm.mjs')))
  const core = wasmCore(new WebAssembly.Module(readFileSync(join(kit, 'engine.wasm'))))
  try {
    const json = (text) => core.decode('json', text)
    const host = json(read('host.json'))
    assert.deepEqual(json(read('engine/host.json')), host)
    const binding = JSON.parse(read('dist/kkwari/binding.mjs').replace(/^export default /, ''))
    assert.deepEqual(binding.host, host)
    assert.equal(binding.external, false)
    return ['en', 'ko'].map((lang) => {
      const name = lang === 'en' ? 'HOST.md' : 'HOST.ko.md'
      const path = join(app, 'node_modules/kkwari', name)
      assert.deepEqual(json(block(path, 'json', '"modules"')), host, name + ' host')
      const { id, ...session } = json(block(path, 'json', '"permissions"'))
      assert.ok(typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id), name + ' session id')
      assert.equal(session.actor, 'mina')
      assert.equal(session.protocol, 'kkwari.session/1')
      const request = block(path, 'json', '"action"')
      assert.deepEqual(json(request), { action: 'pulse.tick', input: { minutes: 5 } })
      const markup = [...readFileSync(path, 'utf8').matchAll(/`(<output>[^`]+<\/button>)`/g)]
      assert.equal(markup.length, 1, name + ' HTML')
      return { name, lang, host, session, request, html: markup[0][1], js: block(path, 'js', 'startKkwari') }
    })
  } finally {
    core.close()
  }
}

async function signIn(page, url, { host, session, request }, password) {
  // The cookie is scoped to /api. Check its script visibility from that
  // path, without asking Playwright to export any live cookie values.
  const anonymous = await page.goto(url + host.session)
  assert.equal(anonymous.status(), 401)
  // Keep the original binding in a browser closure. A new login in another
  // tab can replace the cookie, but it must never retarget this logout.
  return page.evaluateHandle(
    async ({ host, session, password, request }) => {
      const headers = { 'content-type': 'application/json' }
      const login = (password) =>
        fetch('/api/login', {
          method: 'POST',
          headers,
          body: JSON.stringify({ name: session.actor, password }),
        })
      const denied = await login('not-the-issued-code')
      const signed = await login(password)
      const authenticated = await fetch(host.session)
      if (denied.status !== 401 || signed.status !== 200 || authenticated.status !== 200)
        throw Error('Unexpected login or session status')
      if (document.cookie) throw Error('Login cookie readable by the page')

      // Compare all fields locally without putting a response or identifier
      // into a Playwright result or a failed assertion.
      const body = (response) =>
        response.json().catch(() => {
          throw Error('Expected JSON')
        })
      const { id, ...identity } = await body(authenticated)
      if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw Error('Invalid session id')
      const canonical = (value) =>
        JSON.stringify(value, (_, v) => {
          if (!v || typeof v !== 'object' || Array.isArray(v)) return v
          const keys = Object.keys(v).sort()
          return Object.fromEntries(keys.map((key) => [key, v[key]]))
        })
      if (canonical(identity) !== canonical(session)) throw Error('Unexpected session fields or permissions')

      const bound = { ...headers, 'X-Kkwari-Session': id }
      const response = await fetch(host.effects, { method: 'POST', headers: bound, body: request })
      const { kind, api, data } = await body(response)
      if (response.status !== 200 || kind !== 'fact' || api !== 1 || data?.minutes !== 5)
        throw Error('Unexpected pulse.tick response')
      return async () => {
        const result = await fetch('/api/logout', { method: 'POST', headers: bound, body: '{}' })
        return result.status
      }
    },
    { host, session, password, request },
  )
}

async function exercise(browser, guide) {
  const deployed = deployment(app)
  let context, editor
  try {
    const service = await deployed.start()
    const { url, codes, ledger } = service
    context = await browser.newContext()
    const logout = await signIn(await context.newPage(), url, guide, codes.mina)
    const page = await context.newPage()
    const workers = []
    page.on('worker', (worker) => workers.push(new URL(worker.url()).pathname))
    page.setDefaultTimeout(9000)
    // Replace only the two presentation files. Keep Go's original headers
    // and CSP, the entire generated SDK, every service response and socket.
    for (const [path, body] of [
      ['/', '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,">' + guide.html],
      ['/app.mjs', guide.js],
    ])
      await page.route(url + path, async (route) => route.fulfill({ response: await route.fetch(), body }))
    await page.goto(url)
    const button = page.getByRole('button', { name: guide.lang === 'en' ? 'Review' : '검토', exact: true })
    assert(await button.isDisabled())
    assert.equal(workers.length, 0)
    let errors = 0
    page.on('pageerror', () => errors++)
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors++
    })
    await page.evaluate(async () => {
      await import('./app.mjs')
    })
    const shown = (amount, enabled) =>
      until(
        () =>
          page.evaluate(
            ([amount, enabled]) => {
              const button = document.querySelector('button')
              return (
                document.querySelector('output').value === amount &&
                button.disabled === !enabled &&
                !!button.onclick === enabled
              )
            },
            [String(amount), enabled],
          ),
        guide.name + ' total ' + JSON.stringify(amount) + ', review ' + enabled,
      )
    await shown(0, false)
    editor = await openProbe(browser, service, 'mina')
    const add = () => editor.ok('market.adjust', { sku: 'blue', direction: 'add' })
    await add()
    await shown(31000, true)
    await button.click()
    await shown(31000, false)
    await add()
    await shown(56000, true)
    // The example returns send's promise. Inspect that actual submission
    // as well as the state painted by the watch.
    const review = await button.evaluate(async (node) => {
      const result = await node.onclick()
      return [result.lang, result.code, result.rows[0].totalKrw, result.rows[0].reviewing]
    })
    assert.deepEqual(review, [guide.lang, undefined, 56000, true], guide.name + ' review receipt')
    await shown(56000, false)
    assert.deepEqual(ledger().Carts.mina.Items, { blue: 2 })
    assert.equal(ledger().Orders.length, 0)
    const status = await logout.evaluate((send) => send())
    await logout.dispose()
    assert.equal(status, 204)
    await shown('', false)
    assert.deepEqual(workers, ['/kkwari/worker.mjs'])
    assert.equal(errors, 0)
    assert.equal(editor.errors.length, 0)
    return { guide: guide.name, totals: [0, 31000, 56000], reviewed: true, revoked: true }
  } catch (error) {
    throw Error(guide.name + ' browser example failed', { cause: error })
  } finally {
    try {
      await Promise.all([editor?.close(), context?.close()])
    } finally {
      await deployed.close()
    }
  }
}

const guides = await examples()
const browser = await launch('chromium')
const checked = []
try {
  for (const guide of guides) checked.push(await exercise(browser, guide))
} finally {
  await browser.close()
}
console.log(JSON.stringify({ ok: true, chromium: browser.version(), guides: checked }))
