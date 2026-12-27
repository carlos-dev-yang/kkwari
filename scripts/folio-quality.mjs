// Store countable results from real Go processes and the controller/HTTP
// integration suite. Run against the same release as the browser reports.
import { execFileSync } from 'node:child_process'
import { root } from '../node/paths.mjs'
import { ms, round } from './stats.mjs'
import assert from 'node:assert/strict'

const run = (cmd, args, cwd = root) =>
  execFileSync(cmd, args, {
    encoding: 'utf8',
    cwd,
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 16 * 1024 * 1024,
  })
const version = run('go', ['version']).trim()
const backend = root + 'backend/folio'
const begin = ms()
run('go', ['vet', './...'], backend)
const repeats = 3
const records = run('go', ['test', '-json', '-race', '-count=' + repeats, './...'], backend)
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line))
assert.equal(
  records.some((r) => r.Action === 'fail' || r.Action === 'skip'),
  false,
)
const goPasses = records.filter((r) => r.Test && r.Action === 'pass').map((r) => r.Test)
const goNames = [...new Set(goPasses)].sort()
assert.ok(goNames.length > 0)
for (const name of goNames) assert.equal(goPasses.filter((t) => t === name).length, repeats)
const done = ms()
const files = ['tests/folio/go-workflows.mjs', 'tests/folio/transport.mjs']
const summary = run(process.execPath, ['--test', '--test-concurrency=1', '--test-reporter=tap', ...files])
const count = (key) => Number(summary.match(new RegExp('^# ' + key + ' (\\d+)', 'm'))?.[1])
const passed = summary
  .split('\n')
  .filter((s) => s.startsWith('ok '))
  .map((s) => s.replace(/^ok \d+ - /, ''))
assert.ok(passed.length > 0)
assert.equal(passed.length, count('pass'))
assert.equal(count('tests'), count('pass'))
console.log(
  JSON.stringify({
    ok: true,
    go: {
      version,
      vet: true,
      race: true,
      repeats,
      cases: goNames,
      passes: goPasses.length,
      ms: round(done - begin),
    },
    integration: { files, passed, ms: round(ms() - done) },
  }),
)
