// One task per fresh session, using the same independently authored quote cases.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { decide, quote, quoteTool } from '../../examples/print/quote.mjs'
import { withTool } from '../../examples/tools.mjs'
import budget from '../../examples/print/quote/cases/budget.json' with { type: 'json' }
import confirm from '../../examples/print/quote/cases/confirm.json' with { type: 'json' }
import cutoff from '../../examples/print/quote/cases/cutoff.json' with { type: 'json' }
import pair from '../../examples/print/quote/cases/pair.json' with { type: 'json' }
import shipping from '../../examples/print/quote/cases/shipping.json' with { type: 'json' }
import { observeCommands, serve } from './static.mjs'

const [previous, request] = budget.steps
const original = { ...request, expect: budget.expect }
const one = { allowSmaller: true, minimumQuantity: 1, confirm: true }
const two = { ...one, minimumQuantity: 2 }
const tasks = {
  exact: {
    permission: { allowSmaller: false, minimumQuantity: request.input.quantity, confirm: true },
    review: original, expected: 'exactOnly',
  },
  reviewOnly: { permission: { ...one, confirm: false }, review: original, recovery: confirm, expected: 'review' },
  smallerAllowed: { permission: one, review: original, recovery: confirm, expected: 'confirmed' },
  noAlternative: {
    permission: one, review: { ...shipping.steps[1], expect: shipping.expect }, expected: 'noneAffordable',
  },
  cutoff: {
    permission: one, review: { ...cutoff.steps[1], expect: cutoff.expect }, expected: 'noneAffordable',
  },
  pair: { permission: two, review: pair.steps[0], recovery: pair, expected: 'confirmed' },
  belowMinimum: { permission: two, review: cutoff.steps[0], expected: 'belowMinimum' },
}

// Exercise the same client as the installed example. Compare the complete
// trace afterwards, so an expected value cannot choose the next command.
async function exercise(task, submit) {
  const { permission, review, recovery, expected } = tasks[task]
  const steps = []
  const checks = []
  if (task === 'exact') {
    const { action, input } = previous
    steps.push({ action, input, ...await submit(action, input) })
    checks.push(previous)
  }
  const result = await quote(submit, review.input, {
    minimumQuantity: permission.allowSmaller ? permission.minimumQuantity : undefined,
    confirm: permission.confirm,
  })
  steps.push(...result.steps)
  checks.push(review)
  if (recovery) checks.push(recovery.steps[1])
  if (expected === 'confirmed') checks.push({ ...recovery.steps[2], expect: recovery.expect })
  assert.equal(result.decision, expected)
  assert.deepEqual(steps, checks.map(({ action, input = {}, expect }) => {
    const { estimate, refusal, alternative, code, actions } = expect
    return { action, input, row: { ...estimate, ...refusal, ...alternative }, actions, code }
  }))
  return { permission, decision: result.decision, steps }
}

// Probe invalid confirmations separately so they never count as task decisions.
async function probe({ get, send }) {
  const initial = await get()
  assert.deepEqual(initial.actions.map(a => a.action), ['quote.review'])
  assert.deepEqual(initial.rows, [])
  const accepted = await send(initial, previous.action, previous.input)
  const denied = await send(accepted, request.action, request.input)
  const [row] = denied.rows
  // A damaged offer cannot supply an alternative. Zero also conflicts with the
  // quoted alternative price on this particular refusal.
  for (const maxAffordableQuantity of [undefined, null, '1', -1, 0, 1.5, row.quantity]) {
    assert.equal(decide({ ...row, maxAffordableQuantity }, one.minimumQuantity), 'invalidOffer')
  }
  assert.equal(decide({ ...row, minimumTotalKrw: row.alternativeTotalKrw - 1 }, one.minimumQuantity), 'invalidOffer')
  const stale = await send(accepted, 'quote.confirm')
  const blocked = await send(denied, 'quote.confirm')
  assert.deepEqual(stale, { error: { code: 'STALE_VIEW' } })
  assert.deepEqual(blocked, { error: { code: 'NOT_ALLOWED' } })
  assert.deepEqual(await get(), denied)
  return [stale.error.code, blocked.error.code]
}

export async function compareHeadless(app) {
  const report = {}
  for (const task of Object.keys(tasks)) {
    const run = async tool => exercise(task, await quoteTool(tool))
    const cli = await withTool(app, 'quote', 'run', run)
    const mcp = await withTool(app, 'quote', 'mcp', run)
    assert.deepEqual(cli, mcp)
    report[task] = { ...mcp, cli: cli.steps.map(s => s.action), mcp: mcp.steps.map(s => s.action) }
  }
  report.guards = {
    cli: await withTool(app, 'quote', 'run', probe),
    mcp: await withTool(app, 'quote', 'mcp', probe),
  }
  return report
}

async function openQuote(page, origin) {
  const errors = []
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => errors.push(error.message))
  page.on('websocket', socket => errors.push(socket.url()))
  await page.context().route('**/*', route => {
    const request = route.request()
    if (request.method() === 'GET' && new URL(request.url()).origin === origin) return route.continue()
    errors.push(request.url())
    return route.abort()
  })
  await page.goto(origin + '/index.html')
  await page.locator('#review:enabled').waitFor()
  await page.context().setOffline(true)
  page.context().on('request', req => errors.push(req.url()))
  assert.equal(await page.locator('#confirm').isDisabled(), true)
  return errors
}

function visibleQuote() {
  const row = {}
  for (const field of document.querySelectorAll('output[id]')) {
    const value = field.innerText.trim()
    if (value && field.checkVisibility()) row[field.id] = field.id === 'reason' ? value : JSON.parse(value)
  }
  const actions = [...document.querySelectorAll('button:enabled')]
    .filter(button => button.checkVisibility()).map(button => 'quote.' + button.id)
  const status = document.querySelector('#status').innerText
  return { row, actions, code: ['REVIEWED', 'CONFIRMED'].includes(status) ? undefined : status }
}

// A draft can change without advancing the engine revision. Its old estimate
// remains visible, but the refusal and alternative apply only to a fresh review.
async function editDeclined(page, origin) {
  const errors = await openQuote(page, origin)
  const field = name => page.locator('input[name=' + name + ']')
  const { estimate, refusal, alternative, actions, code } = budget.expect
  async function check(status = '', invalid) {
    if (status) {
      await page.locator('#review').click()
      await page.waitForFunction(value => document.querySelector('#status').textContent === value, status)
    }
    const current = status === code
    const row = current ? { ...estimate, ...refusal, ...alternative } : estimate
    assert.deepEqual(await page.evaluate(visibleQuote), { row, actions, code: status })
    for (const id of ['refusal', 'alternative']) assert.equal(await page.locator('#' + id).isVisible(), current)
    assert.equal(await page.locator('#confirm').isDisabled(), true)
    assert.equal(await page.locator('#path').innerText(), invalid ? '$.input.' + invalid : '')
    const marked = await page.locator('input[aria-invalid=true]').evaluateAll(inputs => inputs.map(i => i.name))
    assert.deepEqual(marked, invalid ? [invalid] : [])
  }
  const restore = async () => {
    for (const [name, value] of Object.entries(request.input)) await field(name).fill(String(value))
  }
  await restore()
  await check(code)
  await field('budgetKrw').fill(String(shipping.steps[1].input.budgetKrw))
  await check()
  for (const [name, value, error] of [['quantity', '11', 'OUT_OF_RANGE'], ['budgetKrw', '50000.1', 'INVALID_FORMAT']]) {
    await field(name).fill(value)
    await check(error, name)
    await restore()
    await check()
    await check(code)
  }
  assert.deepEqual(errors, [])
}

async function webTask(task, page, origin) {
  const errors = await openQuote(page, origin)
  const button = page.locator('#confirm')

  const commands = await observeCommands(page)
  const result = await exercise(task, async (action, input) => {
    if (task === 'exact' && input.budgetKrw === request.input.budgetKrw) {
      // Restoring the previous budget must not restore the old approval.
      const field = page.locator('input[name=budgetKrw]')
      await field.fill(String(input.budgetKrw))
      await field.fill(String(previous.input.budgetKrw))
      assert.equal(await button.isDisabled(), true)
    }
    for (const [key, value] of Object.entries(input)) {
      await page.locator('input[name=' + key + ']').fill(String(value))
      assert.equal(await button.isDisabled(), true)
    }
    await page.locator('#' + action.split('.')[1]).click()
    await page.waitForFunction(() => document.querySelector('#status').textContent !== '')
    assert.ok(await page.locator('#status').isVisible())
    const quote = await page.evaluate(visibleQuote)
    if (quote.row.maxAffordableQuantity === 0) assert.ok(await page.locator('#alternative').isHidden())
    return quote
  })
  const trace = await commands()
  assert.deepEqual(trace, result.steps.map(({ action, input }) => ({
    action, input: action === 'quote.review' ? Object.entries(input).map(([k, v]) => [k, String(v)]) : {},
  })))
  assert.deepEqual(errors, [])
  return { trace: trace.map(s => s.action), result }
}

export async function comparePrint(app, headless) {
  const { launch } = await import('../browser.mjs')
  const report = structuredClone(headless)
  const { origin, close } = await serve(join(app, 'dist'))
  let browser
  try {
    browser = await launch('chromium')
    for (const task of Object.keys(tasks)) {
      const page = await browser.newPage()
      const { trace, result } = await webTask(task, page, origin)
      const { permission, decision, steps } = report[task]
      assert.deepEqual(result, { permission, decision, steps })
      report[task].web = trace
      await page.close()
    }
    await editDeclined(await browser.newPage(), origin)
    report.guards.web = 'confirm disabled after edit and refusal'
    return report
  } finally {
    await browser?.close()
    await close()
  }
}
