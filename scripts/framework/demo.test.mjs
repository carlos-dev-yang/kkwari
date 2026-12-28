// The installed CLI suite runs without UI dependencies. The browser suite
// repeats the public selector checks for the two retained pages.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { quote, quoteTool } from '../../examples/print/quote.mjs'

const repo = resolve(import.meta.dirname, '../..')
const web = process.argv.includes('--web')
function demo(t, ...args) {
  const dir = mkdtempSync(join(tmpdir(), 'demo selector '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const result = spawnSync(process.execPath, ['examples/compare.mjs', ...args, '--keep'], {
    cwd: repo, encoding: 'utf8', timeout: 240000, env: { ...process.env, TMPDIR: dir },
  })
  assert.ifError(result.error)
  const apps = readdirSync(dir).filter(f => f.startsWith('kkwari-compare-'))
  return { ...result, apps: apps.map(f => join(dir, f)) }
}

test('an unsupported demo selection stops before creating an app', t => {
  for (const args of [['missing'], ['quote', 'seats'], ['booklet', '--web']]) {
    const run = demo(t, ...args)
    assert.equal(run.status, 1)
    assert.match(run.stderr, args.includes('booklet') ? /booklet has no web page/ : /Select one workflow/)
    assert.deepEqual(run.apps, [])
  }
})

// Use the retained installation. These requests do not come from the quote cases.
function tryQuote(app) {
  function run(args, status, decision, actions) {
    const result = spawnSync(process.execPath, ['quote.mjs', ...args.split(' ')], {
      cwd: app, encoding: 'utf8', timeout: 30000,
    })
    assert.ifError(result.error)
    assert.equal(result.status, status, result.stdout + result.stderr)
    const report = JSON.parse(result.stdout)
    assert.equal(report.decision, decision)
    assert.deepEqual(report.steps.map(s => s.action), actions)
    return report
  }
  const review = 'quote.review', confirm = 'quote.confirm'
  const approved = run('5 96000 --minimum 3 --confirm', 0, 'confirmed', [review, review, confirm])
  assert.equal(approved.steps.at(-1).row.quantity, 4)
  const stopped = run('5 95999 --minimum 4 --confirm', 1, 'belowMinimum', [review])
  assert.equal(stopped.steps[0].row.maxAffordableQuantity, 3)
  run('5 96000 --minimum 3', 0, 'review', [review, review])
  run('5 96000 --confirm', 1, 'exactOnly', [review])
  run('4 96000 --confirm', 0, 'confirmed', [review, confirm])
  run('4 96000', 0, 'review', [review])
  assert.equal(run('11 96000 --confirm', 1, 'stopped', [review]).error.code, 'OUT_OF_RANGE')
  for (const args of ['1.0000000000000001 96000', '5 96000 --minimum 6', '5 96000 --minimum 4 --minimum 1']) {
    const result = spawnSync(process.execPath, ['quote.mjs', ...args.split(' ')], { cwd: app, encoding: 'utf8' })
    assert.equal(result.status, 2)
    assert.equal(result.stdout, '')
  }
}

// Replay the two real reviews with a changed receipt or read. The client
// must stop before a third send, even with explicit permission to confirm.
async function changedReview({ steps, permission }) {
  const [declined, revised] = steps
  async function check(change, expected) {
    let current = { revision: 'initial', actions: [{ action: 'quote.review' }] }
    let calls = 0
    const submit = await quoteTool({
      get: () => current,
      send(view, action) {
        assert.equal(action, 'quote.review')
        const { row, actions, code } = [declined, revised][calls++]
        const receipt = { revision: String(calls), rows: [structuredClone(row)], code, actions: actions.map(action => ({ action })) }
        current = structuredClone(receipt)
        if (calls === 2) change(receipt, current)
        return receipt
      },
    })
    const report = await quote(submit, declined.input, permission)
    assert.equal(calls, 2)
    assert.equal(report.error.code, expected)
  }
  await check((_, read) => { read.revision = 'expired' }, 'STALE_VIEW')
  await check((_, read) => { read.rows[0].totalKrw++ }, 'INCONSISTENT_REVIEW')
  for (const key of ['quantity', 'budgetKrw', 'subtotalKrw', 'totalKrw', 'shippingKrw']) {
    await check((receipt, read) => {
      receipt.rows[0][key]--
      read.rows[0][key]--
    }, 'INCONSISTENT_REVIEW')
  }
}

for (const id of web ? ['seats', 'quote'] : ['seats', 'booklet', 'quote']) {
  test('demo installs and reports only ' + id, async t => {
    const { apps, status, stdout, stderr } = web ? demo(t, id, '--web') : demo(t, id)
    assert.equal(status, 0, stdout + stderr)
    assert.equal(apps.length, 1)
    const [app] = apps
    const result = join(app, 'comparison.json')
    assert.ok(stdout.includes(result))
    assert.deepEqual(readdirSync(join(app, 'engine/features')), [id])
    assert.equal(existsSync(join(app, 'agent.mjs')), id === 'seats')
    assert.equal(existsSync(join(app, 'approval.mjs')), id === 'seats')
    assert.equal(existsSync(join(app, 'quote.mjs')), id === 'quote')
    assert.equal(existsSync(join(app, 'dist/index.html')), web)
    const report = JSON.parse(readFileSync(result))
    if (id === 'quote' && !web) {
      tryQuote(app)
      await changedReview(report.quote.pair)
    }
    assert.deepEqual(Object.keys(report), web && id === 'seats' ? [id, 'seatComparison'] : [id])
    if (web) {
      assert.ok(stdout.includes('python3 -m http.server 8080 --bind 127.0.0.1 --directory dist'))
      const source = join(repo, 'examples', id === 'seats' ? 'booking' : 'print')
      for (const file of ['index.html', 'app.mjs'])
        assert.deepEqual(readFileSync(join(app, 'dist', file)), readFileSync(join(source, file)))
      if (id === 'seats') {
        assert.deepEqual(report.seatComparison.map(task => task.capacity), [4, 4, 3, 3])
        assert.deepEqual(readFileSync(join(app, 'engine/features/seats/mod.rs')), readFileSync(join(source, 'seats/mod.rs')))
      } else {
        assert.deepEqual(report.quote.reviewOnly.web, ['quote.review', 'quote.review'])
        assert.deepEqual(report.quote.belowMinimum.web, ['quote.review'])
        assert.deepEqual(report.quote.pair.web, ['quote.review', 'quote.review', 'quote.confirm'])
      }
    }
    assert.deepEqual(readFileSync(join(app, 'engine/AGENTS.md')), readFileSync(join(repo, 'packages/kkwari/AGENTS.md')))
  })
}
