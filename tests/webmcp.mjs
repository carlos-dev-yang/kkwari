// Chromium's opt-in test API drives the real declarative form. No model
// account, personalized session, browser extension or external token is used.
import assert from 'node:assert/strict'
import { launch } from '../scripts/browser.mjs'
import { startCatalogue } from '../server/catalogue.mjs'
import { compilePlan } from '../publication/plan.mjs'
import { servePublic } from '../server/public.mjs'
import expected from './publication/expect.json' with { type: 'json' }
const flag = '--enable-features=WebMCPTesting'
const service = await startCatalogue({ scope: 'public' })
let app, browser
try {
  app = await servePublic(compilePlan(), {
    port: 0,
    endpoint: service.connection.url,
    key: service.connection.key,
  })
  browser = await launch('chromium', { args: [flag] })
  const page = await browser.newPage()
  const errors = [],
    requests = []
  // listTools() sees only the final state. The browser also diagnoses an
  // incompletely declared tool during a multi-attribute DOM update.
  const diagnostics = []
  const devtools = await page.context().newCDPSession(page)
  devtools.on('Audits.issueAdded', ({ issue }) => {
    const kind = issue.details.genericIssueDetails?.errorType
    if (kind?.startsWith('FormModelContext')) diagnostics.push(kind)
  })
  await devtools.send('Audits.enable')
  page.setDefaultTimeout(5000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (r.method() === 'POST') requests.push(r.url())
  })
  const tools = () => page.evaluate(() => navigator.modelContextTesting.listTools())
  const results = []
  for (const prefix of ['', '/en']) {
    await page.goto(app.url + prefix + '/')
    assert.deepEqual(await tools(), [])
    const initial = await page.goto(app.url + prefix + '/print/')
    assert.doesNotMatch(
      await initial.text(),
      /<form\b[^>]*\s(?:toolname|tooldescription|toolautosubmit)\b/i,
    )
    assert.equal(await page.locator('form[toolname="estimate_print"][tooldescription]').count(), 1)
    const list = await tools()
    assert.deepEqual(diagnostics, [])
    assert.deepEqual(
      list.map((t) => t.name),
      ['estimate_print'],
    )
    const schema = JSON.parse(list[0].inputSchema)
    assert.deepEqual(schema.required, ['copies', 'inks'])
    assert.deepEqual(Object.keys(schema.properties), schema.required)
    for (const [name, max] of [
      ['copies', 10000],
      ['inks', 4],
    ]) {
      const { type, minimum, maximum, multipleOf, description } = schema.properties[name]
      assert.deepEqual([type, minimum, maximum, multipleOf], ['number', 1, max, 1])
      assert.ok(description)
    }
    assert.equal(await page.locator('form[toolautosubmit]').count(), 0)
    const before = service.calls.length,
      posts = requests.length
    const blocked = await page.evaluate(async () => {
      try {
        await navigator.modelContextTesting.executeTool('save_order', '{}')
        return false
      } catch {
        return true
      }
    })
    assert.ok(blocked)
    await page.evaluate(() => {
      window.outcome = navigator.modelContextTesting.executeTool(
        'estimate_print',
        JSON.stringify({ copies: 101, inks: 2 }),
      )
    })
    await page.waitForFunction(() => document.querySelector('[name=copies]').value === '101')
    assert.equal(service.calls.length, before)
    assert.equal(requests.length, posts)
    const done = page.waitForResponse((r) => r.request().method() === 'POST')
    await page.getByRole('button').click()
    const reply = await done
    assert.equal(reply.status(), 200)
    const raw = await page.evaluate(() =>
      Promise.race([window.outcome, new Promise((resolve) => setTimeout(() => resolve(null), 4000))]),
    )
    const doc = JSON.parse(raw)
    assert.deepEqual(doc, await reply.json())
    assert.equal(doc.protocol, expected.protocol)
    assert.equal(doc.kind, 'result')
    assert.deepEqual(doc.rows, [expected.print[0]])
    assert.equal(doc.revision, reply.headers()['relay-revision'])
    assert.deepEqual(requests.slice(posts), [app.url + prefix + '/current'])
    assert.equal(service.calls.length, before + 1)
    assert.equal(service.calls.at(-1).action, 'press.estimate')
    const total = await page.locator('#current-result [data-field=totalKrw] dd').textContent()
    assert.equal(total, prefix ? '19,060 KRW' : '19,060원')
    results.push({
      lang: doc.lang,
      tool: list[0].name,
      unknownActionBlocked: blocked,
      requestsBeforeSubmit: 0,
      requestsAfterSubmit: 1,
      rows: doc.rows,
      total,
    })
  }
  const ready = Promise.withResolvers()
  await page.route(
    '**/current.mjs',
    async (route) => {
      await ready.promise
      await route.continue()
    },
    { times: 1 },
  )
  const previous = requests.length
  await page.goto(app.url + '/print/', { waitUntil: 'commit' })
  const copies = page.locator('input[name=copies]')
  const inks = page.locator('input[name=inks]')
  const original = await page.locator('form').elementHandle()
  try {
    await copies.fill('107')
  } finally {
    ready.resolve()
  }
  await page.waitForLoadState()
  assert.equal(await copies.evaluate((el) => document.activeElement === el), true)
  await copies.press('Tab')
  assert.equal(await inks.evaluate((el) => document.activeElement === el), true)
  await inks.blur()
  await page.waitForFunction(() => navigator.modelContextTesting.listTools().length === 1)
  assert.deepEqual(
    (await tools()).map((tool) => tool.name),
    ['estimate_print'],
  )
  assert.equal(await original.evaluate((form) => form === document.forms[0]), true)
  assert.equal(await copies.inputValue(), '107')
  assert.equal(requests.length, previous)
  assert.deepEqual(diagnostics, [])
  assert.deepEqual(errors, [])
  assert.equal(service.drafts(), 0)
  console.log(
    JSON.stringify({
      ok: true,
      chromium: browser.version(),
      flag,
      results,
      diagnostics,
      lateScriptPreservedInput: true,
      externalModel: false,
    }),
  )
} finally {
  await browser?.close()
  await app?.close()
  await service.close()
}
