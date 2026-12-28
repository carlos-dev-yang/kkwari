// Run selected public workflows in a new npm app. CI uses this entry point too.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { archiveName } from '../scripts/framework/release.mjs'

const root = import.meta.dirname
const features = { seats: 'booking/seats', booklet: 'booklet', quote: 'print/quote' }

function install(app, tar, ids) {
  const run = (cmd, ...args) => execFileSync(cmd, args, { cwd: app, encoding: 'utf8' })
  writeFileSync(join(app, 'package.json'), '{"name":"comparison","private":true}\n')
  cpSync(tar, join(app, 'vendor', archiveName))
  run('npm', 'install', '--save-dev', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', './vendor/' + archiveName)
  const cli = (...args) => JSON.parse(run('./node_modules/.bin/kkwari', ...args))
  cli('init')
  for (const id of ids)
    cpSync(join(root, features[id]), join(app, 'engine/features', id), { recursive: true })
  if (ids.includes('seats')) {
    for (const file of ['agent.mjs', 'approval.mjs']) cpSync(join(root, 'booking', file), join(app, file))
  }
  if (ids.includes('quote')) cpSync(join(root, 'print/quote.mjs'), join(app, 'quote.mjs'))
  cpSync(join(root, 'tools.mjs'), join(app, 'tools.mjs'))
  assert.deepEqual(readdirSync(join(app, 'engine/features')).sort(), ids)
  return cli
}

async function seats(app) {
  const { compareSeats, checkApproval, consentBoundary } = await import('../scripts/framework/booking-headless.mjs')
  await checkApproval(app)
  const result = await compareSeats(app, 4)
  for (const [task, steps] of Object.entries(result)) {
    const { requested, reason, capacity, confirmed } = steps[1].row
    console.log('seats', task, requested, reason, '· capacity', capacity, '· confirmed', confirmed,
      '→', steps.slice(1).map(s => s.step + ' ' + (s.step === 'alternative' ? capacity : s.requested ?? s.row.seatCount)).join(' → '))
  }
  result.consent = await consentBoundary(app)
  console.log('seats 4 → 5 · client', result.consent.client.step, '· direct MCP after new review',
    JSON.stringify(result.consent.directMcpAfterNewReview))
  return result
}

async function quote(app, web) {
  const { compareHeadless, comparePrint } = await import('../scripts/framework/print.mjs')
  const headless = await compareHeadless(app)
  const results = web ? await comparePrint(app, headless) : headless
  for (const [task, { steps, permission, decision, ...channels }] of Object.entries(results)) {
    if (!steps) continue
    console.log('quote', task, Object.keys(channels).join(' + '), '· minimum', permission.minimumQuantity, '→', decision)
    for (const { action, row } of steps) {
      const info = row.reason ?? (row.confirmed ? 'confirmed' : 'reviewed')
      const offer = row.maxAffordableQuantity === undefined ? '' :
        ' · maxAffordableQuantity=' + row.maxAffordableQuantity + ' · minimumTotalKrw=' + row.minimumTotalKrw
      console.log(' ', action, row.quantity, '· budget', row.budgetKrw, '· shipping', row.shippingKrw,
        '· total', row.totalKrw, 'KRW ·', info + offer)
    }
  }
  console.log('quote guards', JSON.stringify(results.guards))
  return results
}

export async function compare(tar, { web, keep, only }) {
  const ids = only === undefined ? Object.keys(features).sort() : [only]
  const app = mkdtempSync(join(tmpdir(), 'kkwari-compare-'))
  const results = {}
  try {
    const cli = install(app, tar, ids)
    const check = cli('check', '--brief')
    assert.deepEqual(check.modules, ids)
    assert.equal(check.effects, 0)
    console.log('Local CLI + MCP ·', ids.join(', '), '·', check.cases, 'cases ·', check.effects, 'external requests')
    if (ids.includes('seats')) results.seats = await seats(app)
    if (ids.includes('booklet')) {
      const { compareBooklet } = await import('../scripts/framework/booklet.mjs')
      results.booklet = await compareBooklet(app, 48,
        { plannedPages: 14, sheets: 4, blanks: 2 }, { plannedPages: 48, sheets: 12, blanks: 0 })
      console.log('booklet', JSON.stringify(results.booklet))
    }
    if (web) {
      const build = cli('build', '--brief')
      assert.deepEqual(build.modules, ids)
      assert.equal(build.requiresEndpoint, false)
      const page = only === 'seats' ? 'booking' : 'print'
      for (const file of ['index.html', 'app.mjs']) cpSync(join(root, page, file), join(app, 'dist', file))
      if (only === 'seats') cpSync(join(app, 'approval.mjs'), join(app, 'dist/approval.mjs'))
    }
    if (ids.includes('quote')) results.quote = await quote(app, web)
    if (web && ids.includes('seats')) {
      // The policy change belongs to the disposable exercise, never the retained app.
      const script = join(root, '../scripts/framework/booking.mjs')
      const args = only === 'seats' ? [script, tar, join(app, 'dist')] : [script, tar]
      results.seatComparison = JSON.parse(execFileSync(process.execPath, args, { encoding: 'utf8' }))
      for (const { task, web } of results.seatComparison)
        console.log('seats', task, 'cli + mcp + web', web.status, '→', web.final)
    }
    if (keep) {
      writeFileSync(join(app, 'comparison.json'), JSON.stringify(results, null, 2) + '\n')
      console.log('App ·', app)
      console.log('Result ·', join(app, 'comparison.json'))
      if (web) console.log('Preview · http://127.0.0.1:8080/')
      console.log('cd', JSON.stringify(app))
      if (web) console.log('python3 -m http.server 8080 --bind 127.0.0.1 --directory dist')
    }
  } catch (error) {
    if (keep) console.error('App ·', app)
    throw error
  } finally {
    if (!keep) rmSync(app, { recursive: true, force: true })
  }
}

if (import.meta.main ?? (process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename)) {
  let options
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true, options: { web: { type: 'boolean' }, keep: { type: 'boolean' } },
    })
    const [only] = positionals
    if (positionals.length > 1 || (only !== undefined && !Object.hasOwn(features, only)))
      throw Error('Select one workflow or omit the name to run all three.')
    if (only === 'booklet' && values.web)
      throw Error('booklet has no web page. Use npm run demo -- booklet --keep')
    options = { ...values, only }
  } catch (error) {
    console.error(error.message)
    console.error('Usage: npm run demo -- [seats|booklet|quote] [--web] [--keep]')
    process.exit(1)
  }
  await compare(resolve(root, '../dist/framework', archiveName), options)
}
