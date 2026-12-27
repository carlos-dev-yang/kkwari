// npm run pack:framework && node packages/kkwari/test/headless-browser.mjs
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import test from 'node:test'
import { launch } from '../../../scripts/browser.mjs'
import { add, checkView, install } from './headless-client.mjs'

test('one application, three independent owners, the same public observations', { timeout: 240000 }, async (t) => {
  const app = install(t)
  const run = app.start('run')
  let local = await run.receive()
  const mcp = app.start('mcp')
  await mcp.initialize()
  let id = 1
  let agent = await mcp.call(id++, 'view_get')
  assert.equal(app.cli('build', '--brief').requiresEndpoint, false)
  const requests = []
  const server = createServer((req, res) => {
    requests.push([req.method, req.url])
    if (req.url === '/') {
      res.setHeader('content-type', 'text/html')
      return res.end('<!doctype html><link rel="icon" href="data:,">')
    }
    if (!/^\/(runtime\/|adapters\/)?[\w-]+\.(mjs|wasm)$/.test(req.url)) return res.writeHead(404).end()
    res.setHeader('content-type', req.url.endsWith('.wasm') ? 'application/wasm' : 'text/javascript')
    res.end(readFileSync(app.file('dist/kkwari' + req.url)))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const browser = await launch('chromium')
  t.after(() => browser.close())
  const page = await browser.newPage()
  const problems = []
  page.on('pageerror', (error) => problems.push(error.message))
  await page.goto('http://127.0.0.1:' + server.address().port)
  let web = await page.evaluate(async () => {
    const { startKkwari } = await import('/index.mjs')
    globalThis.owner = await startKkwari()
    return owner.controller.getSnapshot().meter
  })
  assert.equal(page.workers().length, 1)
  assert.equal(requests.filter(([, url]) => url.endsWith('.wasm')).length, 1)
  const first = requests.length
  function expect(count) {
    const expected = checkView(web, count)
    assert.deepEqual(checkView(agent, count), expected)
    assert.deepEqual(checkView(local, count), expected)
    assert.equal(new Set([web.revision, agent.revision, local.revision]).size, 3)
  }
  expect()
  for (const [amount, next, refusal] of [[3, 3], [9997, 10000], [1, 10000, 'INVALID_INPUT'], [null, 0]]) {
    const message = (view) => amount === null
      ? { revision: view.revision, action: 'meter.clear', input: {} }
      : add(view, amount)
    const [a, b, c] = await Promise.all([
      run.ask(message(local)),
      mcp.call(id++, 'view_send', message(agent), !!refusal),
      page.evaluate(async ({ action, input }) => {
        const controller = owner.controller
        const offer = controller.getSnapshot().meter.actions.find((item) => item.action === action)
        try {
          const receipt = await controller.send(offer, input)
          return { receipt, current: controller.getSnapshot().meter }
        } catch (e) {
          return { error: { code: e.code }, current: controller.getSnapshot().meter }
        }
      }, message(web)),
    ])
    if (refusal) {
      assert.deepEqual(a, { error: { code: refusal } })
      assert.deepEqual(b, a)
      assert.deepEqual(c.error, a.error)
      assert.deepEqual(c.current, web)
      assert.deepEqual(await run.ask({}), local)
      assert.deepEqual(await mcp.call(id++, 'view_get'), agent)
    } else {
      assert.deepEqual(c.current, c.receipt)
      for (const [latest, prior] of [[a, local], [b, agent], [c.current, web]])
        assert.notEqual(latest.revision, prior.revision)
      local = a
      agent = b
      web = c.current
    }
    expect(next)
  }
  assert.deepEqual(requests.slice(first), [])
  await page.evaluate(() => owner.close())
  assert.deepEqual(problems, [])
  await run.finish(1)
  await mcp.finish()
})
