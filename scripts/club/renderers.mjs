// The three views must see 0 → 31,000 → 56,000 without replacing the Worker.
// The old price cannot be submitted, even when the new price is ready for checkout.
import assert from 'node:assert/strict'
import { readFileSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { launch } from '../browser.mjs'
import { deployment } from './launch.mjs'
import { openProbe, until } from './probe.mjs'

assert.equal(process.argv.length, 3, 'Usage: node scripts/club/renderers.mjs <installed app>')
const app = realpathSync(process.argv[2])
const engines = (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')
assert(engines.every((name) => ['chromium', 'webkit', 'firefox'].includes(name)))
const names = ['React', 'Vue', 'DOM']

// Only the test driver supplies the UI libraries. Verify the exports resolve
// inside the external installation and never bundle the controller or Worker.
const bundle = await build({
  stdin: { contents: readFileSync(new URL('./renderer-views.mjs', import.meta.url), 'utf8'), resolveDir: app },
  absWorkingDir: app,
  globalName: 'MarketViews',
  nodePaths: [resolve(import.meta.dirname, '../../node_modules')],
  bundle: true, write: false, minify: true, metafile: true, format: 'iife', target: 'es2022',
  define: {
    'process.env.NODE_ENV': '"production"',
    __VUE_OPTIONS_API__: 'false',
    __VUE_PROD_DEVTOOLS__: 'false',
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
  },
})
const inputs = Object.keys(bundle.metafile.inputs).map((file) => resolve(app, file))
for (const file of ['react.mjs', 'vue.mjs'])
  assert(inputs.includes(join(app, 'node_modules/kkwari/adapters', file)))

async function exercise(browser, service) {
  const client = await openProbe(browser, service, 'mina')
  const { page, link } = client
  let stage = 'start'
  try {
    const [worker] = page.workers()
    let workers = page.workers().length
    page.on('worker', () => workers++)
    const wasmResources = await worker.evaluate(() =>
      performance.getEntriesByName(new URL('./engine.wasm', self.location.href).href, 'resource').length)
    assert.equal(wasmResources, 1)
    await client.ok('pulse.pause') // isolate unrelated chart traffic from the local action checks
    const sibling = await client.context.newPage()
    sibling.setDefaultTimeout(9000)
    sibling.on('pageerror', () => client.errors.push('sibling'))
    // Same cookie and account, directly through Go. The link only counts the primary document.
    await sibling.goto(service.url)
    await sibling.getByTestId('actor').filter({ hasText: 'mina' }).waitFor()
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    // The test driver observes the first committed DOM independently of the
    // application's render functions, including a post-revocation remount.
    await page.evaluate((names) => {
      // Count subscriptions at the adapter boundary. The renderer receives
      // no controller, raw offers or app-wide action functions.
      window.subscriptions = 0
      window.readers = []
      const tracked = (listen) => (callback) => {
        const stop = listen(callback)
        subscriptions++
        return () => {
          stop()
          subscriptions--
        }
      }
      const attach = () => {
        const reader = owner.flows.market.attach()
        readers.push(reader)
        return { ...reader, subscribe: tracked(reader.subscribe), watch: tracked(reader.watch) }
      }
      window.views = MarketViews.createViews({
        get actor() { return owner.actor },
        flows: { market: { attach } },
      })
      window.rendered = (id) => [...document.querySelectorAll('#' + id + ' output, #' + id + ' button:enabled')]
        .filter((node) => node.getClientRects().length)
        .map((node) => node.textContent)
      window.observeFirst = () => {
        const first = window.firstPaint = {}
        const observer = new MutationObserver(() => {
          for (const id of names) {
            const values = rendered(id)
            if (values.length) first[id] ??= values
          }
          if (names.every((id) => first[id])) observer.disconnect()
        })
        observer.observe(document.body, { subtree: true, childList: true })
      }
      observeFirst()
      views.mount()
    }, names)

    const empty = ['market.adjust'], cart = [...empty, 'market.review'], review = ['market.back', 'market.order']
    async function shown(text, buttons, { first = false, screens = names } = {}) {
      const expected = [text, ...buttons]
      await page.waitForFunction(
        ([screens, expected]) => subscriptions === screens.length &&
          screens.every((id) => JSON.stringify(rendered(id)) === JSON.stringify(expected)),
        [screens, expected],
      )
      if (first)
        assert.deepEqual(await page.evaluate(() => firstPaint), Object.fromEntries(names.map((n) => [n, expected])))
      // Compare both public APIs to our scenario, not to each other. The UI
      // owns four buttons. Raw controller probes stay in this driver.
      const states = await page.evaluate(() => {
        const raw = owner.controller.getSnapshot().market
        const view = owner.flows.market.getSnapshot()
        const summary = (row, actions) => [
          row ? [owner.actor, row.totalKrw, row.orders.length].join(' ') : '',
          ...actions.filter((a) => ['market.adjust', 'market.review', 'market.back', 'market.order'].includes(a.action))
            .map((a) => a.action),
        ]
        return {
          raw: summary(raw?.rows[0], raw?.actions ?? []),
          flow: summary(view?.row, Object.values(view?.actions ?? {})),
        }
      })
      assert.deepEqual(states, { raw: expected, flow: expected })
    }
    const click = (id, action) => page.locator('#' + id).getByRole('button', { name: action, exact: true }).click()
    async function send(id, action) {
      await page.evaluate(() => { views.result = null })
      await click(id, action)
      assert.equal(await page.evaluate(() => views.result), 'OK')
    }
    async function defer(action, input = {}) {
      await page.evaluate(([action, input]) => {
        views.defer = true
        const c = owner.controller
        const raw = c.getSnapshot().market.actions.find((o) => o.action === action)
        const call = Object.values(owner.flows.market.getSnapshot().actions).find((o) => o.action === action)
        if (!raw || !call) throw Error('No offer for ' + action)
        window.submission = {
          current: () => c.getSnapshot().market.actions.includes(raw) &&
            Object.values(owner.flows.market.getSnapshot().actions).includes(call),
          raw: () => c.send(raw, input).then(() => 'accepted', (e) => e.code),
          flow: () => call(input).then(() => 'accepted', (e) => e.code),
        }
      }, [action, input])
      for (const name of names) await click(name, action)
      await page.evaluate(() => { views.defer = false })
    }
    async function reject(code) {
      const mark = link.log.length
      // The raw offer and app flow are never detached. At the new price
      // they must fail independently of the three screen lifetimes.
      const result = await page.evaluate(async () => ({
        screens: await views.release(), flow: await submission.flow(), raw: await submission.raw(),
      }))
      assert.deepEqual(result, { screens: names.map(() => code), flow: code, raw: code })
      assert.deepEqual(link.log.slice(mark), [])
      return result
    }

    stage = 'shared cart'
    await shown('mina 0 0', empty, { first: true })
    await send('React', 'market.adjust')
    await shown('mina 31000 0', cart)
    const local = link.log.length
    await send('Vue', 'market.review')
    await shown('mina 31000 0', review)
    await send('DOM', 'market.back')
    await shown('mina 31000 0', cart)
    await send('Vue', 'market.review')
    await shown('mina 31000 0', review)
    const counts = [await page.evaluate(() => subscriptions)]
    await defer('market.order')
    stage = 'detached DOM click'
    // An event handler from a removed panel must be inert even before a
    // different price or offer makes the low-level capability stale.
    const detached = await page.evaluate(() => {
      const order = [...document.querySelectorAll('#DOM button')].find((b) => b.textContent === 'market.order')
      const oldClick = order.onclick
      views.detach('DOM')
      views.result = null
      oldClick()
      return views.result
    })
    assert.equal(detached, 'STALE_VIEW')
    const peers = { screens: ['React', 'Vue'] }
    await shown('mina 31000 0', review, peers)
    stage = 'same-price rejection in each detached screen'
    const removed = await page.evaluate(async () => {
      const peers = readers.map((r) => r.getSnapshot()?.actions.order).filter(Boolean)
      views.detach()
      const closed = readers.every((r) => r.getSnapshot() === undefined && r.getServerSnapshot() === undefined)
      const rejected = await Promise.all(peers.map((order) => order().then(() => 'accepted', (e) => e.code)))
      return { subscriptions, nodes: document.body.childElementCount, closed, rejected, current: submission.current() }
    })
    assert.deepEqual(removed, {
      subscriptions: 0, nodes: 0, closed: true, rejected: ['STALE_VIEW', 'STALE_VIEW'], current: true,
    })
    counts.push(removed.subscriptions)
    assert.equal(service.ledger().Orders.length, 0)
    const localOutbound = link.log.length - local
    assert.equal(localOutbound, 0)

    stage = 'sibling change without views'
    const reading = link.hold('market.read')
    await sibling.getByTestId('add-blue').click()
    assert.equal(await reading.reached(), 200)
    await until(async () => !(await client.offered('market.order')), 'old order withdrawn')
    const pendingKrw = (await client.view('market')).totalKrw
    assert.equal(pendingKrw, 31000)
    assert.deepEqual(await page.evaluate(() => {
      const view = owner.flows.market.getSnapshot()
      return [subscriptions, view.row.totalKrw, Boolean(view.actions.order)]
    }), [0, 31000, false])
    reading.pass()
    await until(async () =>
      (await client.view('market')).totalKrw === 56000 && await client.offered('market.review'), stage)
    assert.deepEqual(service.ledger().Carts.mina.Items, { blue: 2 })
    assert.equal(await page.evaluate(() => subscriptions), 0)
    assert.deepEqual(link.log.slice(local).map(({ via, action }) => [via, action]), [['http', 'market.read']])
    stage = 'first render after sibling change'
    const reattach = link.log.length
    await page.evaluate(() => {
      observeFirst()
      views.mount()
    })
    await shown('mina 56000 0', cart, { first: true })
    counts.push(await page.evaluate(() => subscriptions))
    assert.deepEqual(counts, [3, 0, 3])
    const reattachedKrw = await page.evaluate(() => owner.flows.market.getSnapshot().row.totalKrw)
    const reattachOutbound = link.log.length - reattach
    await send('React', 'market.review')
    await shown('mina 56000 0', review)
    stage = 'old confirmations at the new price'
    const staleMark = link.log.length
    const stale = await reject('STALE_VIEW')
    const staleOutbound = link.log.length - staleMark
    assert.deepEqual(link.log.slice(reattach), [])
    assert.equal(service.ledger().Orders.length, 0)

    stage = 'fresh order, detach before acknowledgement'
    const ordering = link.hold('market.order')
    await page.evaluate(() => { views.result = null })
    await click('DOM', 'market.order')
    assert.equal(await ordering.reached(), 200)
    const db = service.ledger()
    assert.deepEqual(db.Orders.map((o) => [o.Account, o.Amount, o.Items, o.Stage]), [
      ['mina', 56000, { blue: 2 }, 'ordered'],
    ])
    assert.equal(db.Available.blue, 82)
    await page.evaluate(() => views.detach('DOM'))
    assert.equal(await page.evaluate(() => subscriptions), 2)
    stage = 'late order acknowledgement'
    ordering.pass()
    const settled = await page.evaluate(() => views.result)
    assert.equal(settled, 'OK')
    await shown('mina 0 1', empty, peers)
    const single = link.log.length
    await page.evaluate(() => views.mount('DOM'))
    await shown('mina 0 1', empty)
    assert.deepEqual(link.log.slice(single), [])
    assert.equal(link.log.filter((m) => m.action === 'market.order').length, 1)
    assert.equal(link.log.filter((m) => m.action === '/api/session').length, 1)
    assert(workers === 1 && page.workers()[0] === worker && link.ready())

    stage = 'session replacement'
    await defer('market.adjust', { sku: 'blue', direction: 'add' })
    await sibling.getByTestId('logout').click()
    await shown('', [])
    await sibling.getByTestId('login-name').selectOption('jun')
    await sibling.getByTestId('login-code').fill(service.codes.jun)
    await sibling.getByTestId('login-submit').click()
    await sibling.getByTestId('actor').filter({ hasText: 'jun' }).waitFor()
    stage = 'revoked confirmations after account change'
    const revoked = await reject('FORBIDDEN')
    assert(await page.evaluate(() => readers.every((r) =>
      r.getSnapshot() === undefined && r.getServerSnapshot() === undefined)))
    stage = 'remount after revocation'
    const closed = link.log.length
    await page.evaluate(() => {
      views.detach()
      observeFirst()
      views.mount()
    })
    await shown('', [], { first: true })
    assert(await page.evaluate(() => owner.actor === undefined && !owner.connection.getSnapshot() &&
      Object.keys(owner.controller.getSnapshot()).length === 0 &&
      Object.keys(owner.controller.getServerSnapshot()).length === 0 &&
      [owner.flows.market, ...readers].every((r) => r.getSnapshot() === undefined &&
        r.getServerSnapshot() === undefined)))
    assert.deepEqual(link.log.slice(closed), [])
    assert.equal(workers, 1)
    assert.deepEqual(service.ledger().Orders, db.Orders)
    assert.deepEqual(service.ledger().Operations, db.Operations)
    assert.equal(client.errors.length, 0)
    return {
      version: browser.version(), workers, wasmResources, subscriptions: counts, pendingKrw, reattachedKrw,
      localOutbound, reattachOutbound, staleOutbound, staleRejected: stale.screens.length,
      revokedRejected: revoked.screens.length, detached: [...removed.rejected, detached], settled,
      raw: { stale: stale.raw, revoked: revoked.raw }, flow: { stale: stale.flow, revoked: revoked.flow },
      orders: db.Orders.length, orderKrw: db.Orders[0].Amount,
    }
  } catch (error) {
    const actions = link.log.slice(-8).map(({ action }) => action).join(' → ')
    throw Error('Renderers failed at ' + stage + ' (' + error.name + '). Last requests ' + actions)
  } finally {
    await client.close()
  }
}

const browsers = {}
for (const name of engines) {
  const browser = await launch(name)
  const deployed = deployment(app)
  try {
    browsers[name] = await exercise(browser, await deployed.start())
  } finally {
    await Promise.all([browser.close(), deployed.close()])
  }
}
console.log(JSON.stringify({ ok: true, views: names, browsers }))
