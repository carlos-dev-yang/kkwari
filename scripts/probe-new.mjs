// End-to-end addition of a new module from an empty build directory.
// Exercise the public authoring commands and the production web binding.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { launch } from './browser.mjs'
import { machine } from './stats.mjs'
import { disposable } from './disposable.mjs'

const copy = disposable()
const { kkwari, run, dir } = copy
const output = { date: new Date(), machine: machine(), steps: [] }
function ok(...args) {
  const { status, data, ms } = kkwari(...args)
  assert.equal(status, 0, JSON.stringify(data.error ?? data.reports?.at(-1)))
  output.steps.push({ command: './kkwari ' + args.join(' '), ms, cases: data.cases, runs: data.runs })
  return data
}
let app
let browser
try {
  assert.ok(!existsSync(join(dir, 'dist')))
  assert.ok(!existsSync(join(dir, 'target')))
  output.files = ok('new', 'tally').created
  assert.equal(output.files.length, 5)
  assert.ok(output.files.every((f) => f.startsWith('engine/features/tally/')))
  assert.equal(kkwari('new', 'tally').data.error.code, 'MODULE_EXISTS')
  for (const bad of ['try', 'self', 'type', 'all', '../path', 'foo-bar'])
    assert.equal(kkwari('new', bad).data.error.code, 'INVALID_MODULE')
  assert.equal(ok('check', 'tally').runs, 6)
  // The independent directory can be supplied without editing author cases.
  mkdirSync(join(dir, 'independent'))
  const oracle = JSON.parse(copy.read('engine/features/tally/cases/add.json'))
  oracle.name = 'separate expectation'
  oracle.expect.tallyCount = 7
  copy.write('independent/proof.json', JSON.stringify(oracle))
  const bad = kkwari('check', 'tally', '--against', 'independent')
  assert.equal(bad.status, 1)
  const found = bad.data.reports.at(-1)
  assert.equal(found.file, 'external/proof.json')
  assert.deepEqual(found.diff, { path: '$.expect.tallyCount', expected: 7, actual: 9 })
  output.heldOut = { file: found.file, diff: found.diff, ms: bad.ms }
  oracle.expect.tallyCount = '9'
  copy.write('independent/proof.json', JSON.stringify(oracle))
  const invalid = kkwari('check', 'tally', '--against', 'independent')
  assert.equal(invalid.status, 1)
  assert.equal(invalid.data.runs, 0)
  assert.equal(invalid.data.error.path, '$.expect.tallyCount')
  assert.equal(invalid.data.error.file, 'external/proof.json')
  oracle.expect.tallyCount = 9
  copy.write('independent/proof.json', JSON.stringify(oracle))
  assert.equal(ok('check', 'tally', '--against', 'independent').runs, 9)
  const tools = ok('local', 'tally', 'tools').tools
  assert.deepEqual(
    tools.map((t) => t.name),
    ['tally_add', 'tally_clear'],
  )
  const data = ok('local', 'tally', 'run', 'tally.add', '{"amount":8}')
  assert.equal(data.tallyCount, 8)
  assert.ok(!existsSync(join(dir, 'dist')))
  const full = run('npm', ['run', 'check'])
  assert.equal(full.status, 0, full.stderr.slice(-1700) + ' ' + full.stdout.slice(-1400))
  output.steps.push({ command: 'npm run check', ms: full.ms })
  const verified = ok('verify')
  assert.equal(verified.ok, true)
  assert.equal(verified.runs, verified.cases * 6)
  assert.deepEqual(ok('tools', '--module', 'tally').tools, tools)

  const { start } = await import(pathToFileURL(join(dir, 'server/main.mjs')))
  app = await start(0)
  browser = await launch('chromium')
  output.browser = browser.version()
  const errors = []
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(5000)
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('console', (msg) => {
    if (['warning', 'error'].includes(msg.type())) errors.push(msg.text())
  })
  for (const target of ['native', 'wasm']) {
    await page.goto(app.url + '/?example=tally&mode=' + target)
    await page.locator('#generated input[name=amount]').fill('8')
    await page.locator('#invoke:enabled').click()
    await page.locator('#generated[data-phase=counted]').waitFor()
    const value = async () => JSON.parse(await page.locator('#generated-result pre').textContent())
    assert.deepEqual(await value(), { tallyCount: 8 })
    await page.locator('[data-command="tally.clear"] button').click()
    await page
      .getByText(/"tallyCount": 0/)
      .first()
      .waitFor({ state: 'attached' })
    assert.deepEqual(await value(), { tallyCount: 0 })
    await page.locator('#compare:enabled').click()
    await page.getByText('6개 경로 일치', { exact: true }).waitFor()
    assert.equal(await page.locator('#matrix td[data-ok=true]').count(), 6)
    output.steps.push({ target, form: true, tool: true, comparisons: 6 })
  }
  assert.deepEqual(errors, [])
  output.ok = true
  console.log(JSON.stringify(output, null, 2))
} finally {
  await browser?.close()
  await app?.close()
  copy.close()
}
