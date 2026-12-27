// npm run pack:framework && node packages/kkwari/test/headless-browser.mjs
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import test from 'node:test'
import { launch } from '../../../scripts/browser.mjs'
import { add, checkView, install } from './headless-client.mjs'

async function openBrowser(t, app) {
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
  const initial = await page.evaluate(async () => {
    const { startKkwari } = await import('/index.mjs')
    globalThis.owner = await startKkwari()
    return owner.controller.getSnapshot().meter
  })
  assert.equal(page.workers().length, 1)
  assert.equal(requests.filter(([, url]) => url.endsWith('.wasm')).length, 1)
  const first = requests.length
  async function finish() {
    assert.deepEqual(requests.slice(first), [])
    await page.evaluate(() => owner.close())
    assert.deepEqual(problems, [])
  }
  return { initial, page, finish }
}

test('one application, three independent owners, the same public observations', { timeout: 240000 }, async (t) => {
  const app = install(t)
  const run = app.start('run')
  let local = await run.receive()
  const mcp = app.start('mcp')
  await mcp.initialize()
  let id = 1
  let agent = await mcp.call(id++, 'view_get')
  assert.equal(app.cli('build', '--brief').requiresEndpoint, false)
  const { initial, page, finish } = await openBrowser(t, app)
  let web = initial
  function expect(count) {
    const expected = checkView(web, count)
    assert.deepEqual(checkView(agent, count), expected)
    assert.deepEqual(checkView(local, count), expected)
    assert.equal(new Set([web.revision, agent.revision, local.revision]).size, 3)
  }
  expect()
  // Reject malformed JSON inputs at their advertised field before any
  // command runs. All three owners must still offer the very same revision.
  for (const [input, code] of [
    [{}, 'MISSING_FIELD'],
    [{ amount: '1' }, 'INVALID_TYPE'],
    [{ amount: 1.5 }, 'INVALID_TYPE'],
    [{ amount: 0 }, 'OUT_OF_RANGE'],
    [{ amount: 10001 }, 'OUT_OF_RANGE'],
    [{ amount: 2 ** 53 }, 'OUT_OF_RANGE'],
  ]) {
    const message = ({ revision }) => ({ revision, action: 'meter.add', input })
    const error = { code, path: '$.input.amount' }
    assert.deepEqual(await run.ask(message(local)), { error })
    assert.deepEqual(await mcp.call(id++, 'view_send', message(agent), true), { error })
    const actual = await page.evaluate(async (input) => {
      const flow = owner.flows.meter
      try { await flow.getSnapshot().actions.add(input) }
      catch (e) { return { error: { code: e.code, path: e.path }, current: owner.controller.getSnapshot().meter } }
    }, input)
    assert.deepEqual(actual, { error, current: web })
    assert.deepEqual(await run.ask({}), local)
    assert.deepEqual(await mcp.call(id++, 'view_get'), agent)
  }
  for (const [amount, next, refusal] of [
    [3, 3], [9996, 9999], [2, 9999, 'INVALID_INPUT'], [1, 10000], [null, 0],
  ]) {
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
    if (next === 10000) {
      // The browser no longer has an Add handle. Native callers that forge
      // the action name against this fresh revision must also be refused.
      assert.deepEqual(await run.ask(add(local, 1)), { error: { code: 'NOT_ALLOWED' } })
      assert.deepEqual(await mcp.call(id++, 'view_send', add(agent, 1), true), { error: { code: 'NOT_ALLOWED' } })
      assert.deepEqual(await run.ask({}), local)
      assert.deepEqual(await mcp.call(id++, 'view_get'), agent)
    }
  }
  await finish()
  await run.finish(1)
  await mcp.finish()
})

const expectedView = step => ({ case: 'add', step, scope: 'public', grants: [],
  fields: ['meterCount', 'details'], actions: ['meter.add', 'meter.clear'] })

function addOptionalColumn(app) {
  const write = (path, value) => app.write('engine/features/meter/' + path, value)
  const read = path => app.read('engine/features/meter/' + path)
  const add = amount => ({ action: 'meter.add', input: { amount } })
  const clear = { action: 'meter.clear', input: {} }
  // 합계 9에서는 부가 태그가 없어도 합계와 순번을 표시해야 한다.
  write('cases/add.json', {
    name: 'add', scope: 'public', steps: [add(1), clear, add(9)],
    expect: { phases: ['blank', 'counted', 'counted', 'counted'], effects: [],
      meterCount: 9, details: [{ idx: 9 }], actions: ['meter.add', 'meter.clear'] },
  })
  write('views.json', [expectedView(1)])
  const contract = JSON.parse(read('contract.json'))
  contract.version++
  contract.types = { Info: { idx: [0, 10000], 'tag?': 'text:16' } }
  contract.output.details = { items: 'Info', max: 1 }
  contract.view.groups = [{ path: 'details', ko: '상세', en: 'Details' }]
  contract.view.columns.push(
    { path: 'details[].idx', grant: 'public', unit: 'count', ko: '순번', en: 'Number' },
    { path: 'details[].tag', grant: 'public', unit: 'text', ko: '태그', en: 'Tag' },
  )
  write('contract.json', contract)
  const rule = read('mod.rs')
  const marker = 'meter_count: Some(self.count),'
  if (!rule.includes(marker)) throw Error('Unexpected meter template')
  write('mod.rs', rule.replace(marker, marker + `
            details: Some(vec![Info {
                idx: self.count,
                tag: if self.count == 9 { None } else { Some("ok".into()) },
            }]),`))
}

test('optional cells preserve the required index in Worker, JSON Lines and MCP', { timeout: 240000 }, async t => {
  const app = install(t, addOptionalColumn)
  // Start with just the first display expectation. The final step must
  // still work in a real app when an optional value is absent.
  assert.equal(app.cli('check', 'meter', '--brief').viewChecks, 1)
  assert.equal(app.cli('build', '--brief').viewChecks, 2)
  assert.match(app.read('dist/kkwari/index.d.mts'), /readonly idx: number; readonly tag\?: string/)
  const run = app.start('run')
  // The first frame signals that the CLI released the project build lock.
  const local = await run.receive()
  const mcp = app.start('mcp')
  await mcp.initialize()
  const { initial, page, finish } = await openBrowser(t, app)
  let id = 1
  let frames = [local, await mcp.call(id++, 'view_get'), initial]
  for (const [amount, count] of [[1, 1], [null, 0], [9, 9]]) {
    const send = frame => amount === null
      ? { revision: frame.revision, action: 'meter.clear', input: {} }
      : add(frame, amount)
    const current = await Promise.all([
      run.ask(send(frames[0])),
      mcp.call(id++, 'view_send', send(frames[1])),
      page.evaluate(async amount => {
        const flow = owner.flows.meter
        const actions = flow.getSnapshot().actions
        if (amount === null) await actions.clear({})
        else await actions.add({ amount })
        const frame = flow.getSnapshot()
        return {
          revision: frame.revision, rows: frame.rows,
          actions: Object.values(frame.actions).map(({ action }) => ({ action })),
        }
      }, amount),
    ])
    for (const [i, frame] of current.entries()) {
      assert.notEqual(frame.revision, frames[i].revision)
      assert.deepEqual(frame.actions.map(a => a.action), ['meter.add', 'meter.clear'])
      assert.deepEqual(frame.rows, [{
        meterCount: count, details: [count === 9 ? { idx: 9 } : { idx: count, tag: 'ok' }],
      }])
    }
    frames = current
  }
  await finish()
  await run.finish()
  await mcp.finish()
  app.write('engine/features/meter/views.json', [expectedView(1), expectedView(3)])
  assert.equal(app.cli('check', 'meter', '--brief').viewChecks, 2)
})
