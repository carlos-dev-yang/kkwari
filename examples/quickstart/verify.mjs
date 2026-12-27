// Use only the public CLI, including in the source ZIP. Run from any directory.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const cwd = fileURLToPath(new URL('../../', import.meta.url))
const launcher = 'kkwari'
function run(...args) {
  const result = spawnSync(process.execPath, [launcher, ...args], { cwd, encoding: 'utf8' })
  if (result.error) throw result.error
  if (result.status !== 0) {
    // A failing check writes structured diagnostics to stdout. Keep the first
    // difference even if several other cases already succeeded.
    let detail = result.stderr || result.stdout
    try {
      const report = JSON.parse(result.stdout)
      const first = report.reports?.find(row => !row.ok)
      detail = [first?.file, JSON.stringify(report.error ?? first?.diff ?? first?.error ?? first?.mismatches)]
        .filter(Boolean).join(' ') || detail
    } catch { /* An unavailable compiler can fail before producing JSON. */ }
    throw Error('./' + launcher + ' ' + args.join(' ') + '\n' + detail.trim())
  }
  return JSON.parse(result.stdout)
}

function quote() {
  const result = run('local', 'edition', 'run', 'edition.quote', '{"copies":101,"inks":2}')
  assert.deepEqual(result.quote, { copies: 101, inks: 2, sheets: 61, impressions: 122, totalKrw: 15760 })
  const check = run('check', 'edition', '--case', 'quote', '--json')
  assert(check.ok && check.cases === 1 && check.runs === 3)
  assert.equal(check.effects, 0, 'A local quote must not contact a service')
  assert.deepEqual(check.reports[0].final.quote, result.quote, 'Undo must restore the first quote')
  console.log('PASS  CLI quote · KRW ' + result.quote.totalKrw + ' · 0 service calls')
}

function votes() {
  const check = run('check', 'vote', '--against', 'examples/quickstart/cases', '--json')
  assert(check.ok)
  // A valid scenario can still be the wrong example. Require the lost reply
  // and distinguish automatic recovery from the extra lookup in vote/lost.
  function expect(file, inputs, effects, used, lost) {
    const row = check.reports.find(item => item.file === file)
    assert(row?.ok && row.runs === 3, file + ' must run on web, CLI and MCP adapters')
    assert.deepEqual(row.effects, effects, file + ' service calls')
    assert.equal(row.inputs, inputs, file + ' user actions')
    assert.equal(row.phases.includes('voteUnknown'), lost, file + ' missing receipt')
    assert.equal(row.final.ballot.used, used, file + ' recorded votes')
    return row.effects.join(' → ')
  }
  const submit = ['vote.select', 'vote.submit']
  const recover = [...submit, 'vote.status']
  const normal = expect('vote/single', 3, submit, 1, false)
  console.log('PASS  vote/single · ' + normal + ' · 1 vote, duplicate refused')
  const denied = expect('vote/denied', 2, ['vote.select'], 0, false)
  console.log('PASS  vote/denied · ' + denied + ' · NOT_ALLOWED, 0 votes')
  expect('vote/lost', 3, [...recover, 'vote.status'], 1, true)
  const receipt = expect('external/receipt.json', 3, recover, 1, true)
  console.log('PASS  external/receipt.json · ' + receipt + ' · 1 vote, no resubmission')
}

try {
  quote()
  votes()
  await import('./mcp.mjs')
} catch (error) {
  console.error('FAIL  ' + error.message)
  process.exitCode = 1
}
