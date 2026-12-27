// Run from the repository root after npm run build. No default app entry uses these bundles.
import assert from 'node:assert/strict'
import { launch } from '../../scripts/browser.mjs'
import { bundle, checkTypes } from './build.mjs'
import { trial } from './scenario.mjs'
import { root } from '../../node/paths.mjs'
import { fingerprint } from '../../scripts/client/fingerprint.mjs'
import { source } from '../../scripts/client/source.mjs'

const ids = ['A', 'B', 'BW', 'C']
const modes = ['kept', 'detached', 'other']
const args = process.argv.slice(2)
const json = args.includes('--json')
const selected = args.filter(x => x !== '--json')
if (selected.length && (selected.length !== 2 || !ids.includes(selected[0]) || !modes.includes(selected[1])))
  throw Error('node experiments/order/verify.mjs [A|B|BW|C kept|detached|other] [--json]')

// Each implementation occurs once per position and once after each other
// implementation, per lifecycle. Reverse the lifecycle order every round.
function schedule() {
  const plan = []
  for (let round = 0; round < 4; round++) {
    for (const mode of round % 2 ? ['detached', 'kept'] : ['kept', 'detached']) {
      for (const i of [0, 1, 3, 2]) plan.push([ids[(round + i) % 4], mode])
    }
  }
  for (const id of ids) plan.push([id, 'other'])
  return plan
}

const round = n => Math.round(n * 100) / 100
function stats(values) {
  const sorted = values.sort((a, b) => a - b)
  const n = sorted.length
  const mid = (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2
  return [round(mid), round(sorted[Math.ceil(n * 0.95) - 1])]
}

const baseProduct = fingerprint(root)
const input = source()
const start = performance.now()
const plan = selected.length ? [selected] : schedule()
const buildMs = {}, prepared = {}, bytes = {}, runs = []
checkTypes()
const typeMs = performance.now() - start
for (const id of new Set(plan.map(([id]) => id))) {
  const since = performance.now()
  prepared[id] = await bundle(id)
  buildMs[id] = performance.now() - since
}
const browser = await launch('chromium')
try {
  for (const [id, mode] of plan) {
    const { bytes: size, ...run } = await trial(browser, prepared[id], id, mode)
    bytes[id] ??= size
    assert.deepEqual(size, bytes[id], 'the same bundle should have the same cold payload')
    runs.push(run)
    if (!json) console.error(runs.length + '/' + plan.length, id, mode, 'passed', round(run.runMs), 'ms')
    if (run.after200.length) console.error(id, mode, 'Chromium ERR_ABORTED after HTTP 200', run.after200)
  }
} finally {
  await browser.close()
}

const totalMs = performance.now() - start
assert.deepEqual(fingerprint(root), baseProduct, 'Base app changed during comparison')
assert.equal(source(), input, 'Source changed during comparison')
const summary = []
for (const id of ids) for (const mode of modes.slice(0, 2)) {
  const rows = runs.filter(x => x.id === id && x.mode === mode)
  if (!rows.length) continue
  const row = { id, mode, n: rows.length, bytes: bytes[id].total }
  for (const key of ['readyMs', 'review', 'back', 'diagnosticMs', 'runMs', 'compileMs', 'initMs']) {
    if (rows[0][key] !== undefined) row[key] = stats(rows.flatMap(x => x[key]))
  }
  summary.push(row)
}

const env = { node: process.version, os: process.platform, arch: process.arch, chromium: browser.version() }
if (json) {
  const line = value => JSON.stringify(value, (_, v) => typeof v === 'number' ? round(v) : v)
  // Keep individual trials reviewable, one per line.
  console.log(line({ env, source: input, baseProduct, typeMs, buildMs, totalMs, bytes, summary }).slice(0, -1)
    + ',\n"runs":[\n' + runs.map(line).join(',\n') + '\n]}')
} else {
  console.log(env, { typeMs: round(typeMs), buildMs, totalMs: round(totalMs), passed: runs.length })
  console.log('Times in ms, [median, nearest-rank p95]. Other-order controls excluded.')
  console.table(summary)
  console.table(bytes)
}
