// This suite does not replay one caller's service observations. Every run
// opens a fresh engine AND a fresh service. Check the independently written
// oracle before comparing all frames, replies, next actions and backend stats.
import { engines } from '../node/cores.mjs'
import { capture, difference } from '../node/lab.mjs'
import { names, load, expectation, validateScenario } from '../node/scenarios.mjs'
import { expiry, entitlement, quotes, availability } from '../tests/conditions.mjs'
import { ms, round } from './stats.mjs'

const started = ms()
const groups = {
  files: names().map((k) => [k, load(k)]),
  ...Object.fromEntries(
    [expiry, entitlement, quotes, availability].map((generate) => [
      generate.name,
      [...generate()].map((s) => [s.name, validateScenario(s)]),
    ]),
  ),
}
const report = {
  ok: true,
  method: 'Each adapter runs against a separate fixture, with no network or real-time wait.',
  targets: ['native', 'wasm'],
  channels: ['web', 'cli', 'ai'],
  groups: {},
  cases: 0,
  runs: 0,
  frames: 0,
  effects: 0,
}
const pool = engines()
try {
  outer: for (const [group, docs] of Object.entries(groups)) {
    const count = (report.groups[group] = { cases: 0, runs: 0 })
    for (const [name, scenario] of docs) {
      let baseline
      for (const target of report.targets)
        for (const channel of report.channels) {
          const run = await capture(pool, scenario, target, channel)
          const diff = expectation(scenario, run) ?? (baseline && difference(baseline, run))
          if (diff) {
            report.ok = false
            report.failure = { group, name, channel, target, diff, scenario }
            process.exitCode = 1
            break outer
          }
          baseline ??= run
          count.runs++
          report.runs++
          report.frames += run.trace.frames.length
          report.effects += run.trace.frames.filter((x) => x.effect).length
        }
      report.cases++
      count.cases++
    }
  }
} finally {
  pool.close()
}
report.elapsedMs = round(ms() - started)
console.log(JSON.stringify(report, null, 2))
