// One immutable build. Independent Go processes, databases, browser contexts
// and runners for each engine. Run the common headless check only once.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { parseArgs, promisify } from 'node:util'
import { root } from '../../node/paths.mjs'
import { fingerprint } from './fingerprint.mjs'
import { headlessGroups, release, selectGroups } from './groups.mjs'
import { inspectRuns } from './observations.mjs'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { details: { type: 'boolean' }, release: { type: 'boolean' }, 'isolated-firefox': { type: 'boolean' } },
})
const isolated = !!values['isolated-firefox']
if (isolated && process.platform !== 'darwin') throw Error('--isolated-firefox requires macOS')
if (values.release && positionals.length) throw Error('Use --release alone or select specific groups')
const names = selectGroups(values.release ? release : positionals)
const groups = names.filter((g) => !headlessGroups.includes(g))
const shared = names.filter((g) => headlessGroups.includes(g))
const product = fingerprint(root)
const start = performance.now()
const engines = ['chromium', 'webkit', 'firefox']
async function run(engine, selected) {
  const separate = isolated && engine === 'firefox'
  const entry = separate ? 'mac-firefox' : 'verify'
  const env = { ...process.env, KKWARI_BROWSERS: engine }
  const proc = promisify(execFile)(process.execPath, ['scripts/client/' + entry + '.mjs', ...selected], {
    cwd: root, env, maxBuffer: 32 * 1024 * 1024,
  })
  proc.child.stderr.pipe(process.stderr, { end: false })
  try {
    const report = JSON.parse((await proc).stdout)
    assert.equal(report.ok, true)
    assert.deepEqual(report.product, product)
    const { rows, versions } = inspectRuns(report.data, selected, engine === 'headless' ? [] : [engine])
    return {
      name: engine, isolated: separate, version: versions[engine],
      ok: true, rows, ms: report.ms, groups: selected.length,
      ...(values.details && { data: report.data }),
    }
  } catch (err) {
    return { name: engine, isolated: separate, ok: false, error: err.message.split('\n')[0] }
  }
}
const jobs = groups.length ? engines.map((name) => run(name, groups)) : []
if (shared.length) jobs.push(run('headless', shared))
const results = await Promise.all(jobs)
assert.deepEqual(fingerprint(root), product, 'Client artifacts changed during the matrix')
const ok = results.every((r) => r.ok)
const ms = Math.round(performance.now() - start)
console.log(JSON.stringify({ ok, product, ms, groups: names, results }, null, 2))
if (!ok) process.exitCode = 1
