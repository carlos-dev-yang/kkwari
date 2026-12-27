// Run the checked source plus the real browser exercise. Preserve the
// framework summaries so a reviewer can distinguish cases from comparisons.
import { execFileSync } from 'node:child_process'
import { root } from '../node/paths.mjs'
import { machine, ms, round } from './stats.mjs'
import { stripVTControlCharacters } from 'node:util'
function run(cmd, args) {
  const started = ms()
  const output = stripVTControlCharacters(
    execFileSync(cmd, args, {
      encoding: 'utf8',
      cwd: root,
      maxBuffer: 48 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'inherit'],
    }),
  )
  return { output, ms: round(ms() - started) }
}
const suite = run('npm', ['run', 'check'])
const browsers = run(process.execPath, ['tests/browser.mjs'])
const rust = [...suite.output.matchAll(/test result: ok\. (\d+) passed/g)].map((m) => Number(m[1]))
const node = (key) => {
  const summary = suite.output.match(new RegExp('^[ℹ#] ' + key + ' (\\d+)', 'm'))
  return summary ? Number(summary[1]) : null
}
const result = {
  ok: true,
  machine: machine(),
  date: new Date(),
  check: {
    command: 'npm run check',
    ms: suite.ms,
    rustPassed: rust.length ? rust.reduce((a, b) => a + b) : null,
    node: { tests: node('tests'), passed: node('pass'), failed: node('fail'), skipped: node('skipped') },
    release: suite.output.split('\n').find((l) => l.includes('scenarios · ')) ?? null,
    checks: [
      'rustfmt',
      'clippy',
      'modules',
      'build',
      'stream types',
      'cargo test',
      'node --test',
      'kkwari verify',
    ],
  },
  browsers: {
    command: 'node tests/browser.mjs',
    ms: browsers.ms,
    passes: browsers.output.split('\n').filter((l) => l.includes(' PASS ·')),
  },
}
if (!result.browsers.passes.length) throw Error('No browser ran')
console.log(JSON.stringify(result, null, 2))
