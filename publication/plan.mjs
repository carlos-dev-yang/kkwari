import { spawnSync } from 'node:child_process'
import { binaries, root } from '../node/paths.mjs'
import { fail, freeze } from './core.mjs'
const plans = new WeakSet()
export function requirePlan(plan) {
  if (!plans.has(plan)) fail('UNVERIFIED_PLAN')
}

// The only route from authored files into the publisher. No JSON.parse on
// input files, including when the same CLI runs in a clean working copy.
function run(directory) {
  const result = spawnSync(binaries() + 'kkwari-publication', [directory], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  })
  if (result.error || !result.stdout) fail('COMPILER_UNAVAILABLE', '$', 'run ./kkwari docs check')
  const reply = JSON.parse(result.stdout)
  if (!reply.ok) {
    const d = reply.error
    const match = /^\$\.(pages|reads)\.([a-z0-9-]+)|^\$\.(site)\b/.exec(d.path)
    if (match) d.file = (match[3] ?? match[1] + '/' + match[2]) + '.json'
    throw Object.assign(new Error(d.code), { code: d.code, diagnostic: d })
  }
  if (result.status !== 0) fail('COMPILER_FAILED')
  return reply
}
export function describePublication() {
  return freeze(run('--describe').description)
}
export function compilePlan(directory = root + 'publication') {
  const reply = run(directory)
  if (!reply.plan) fail('COMPILER_FAILED')
  plans.add(reply.plan)
  return freeze(reply.plan)
}
