// Each test owns a new database, server process, ports and browser context.
// Do not share the developer's demo or any expected output between cases.
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { fingerprint } from './fingerprint.mjs'
import { root } from '../../node/paths.mjs'
import { selectGroups } from './groups.mjs'
import { inspectRuns } from './observations.mjs'

// Use the release runner in place of a second, overlapping browser pass.
// It re-enters this file with explicit groups and one browser per process.
if (process.argv[2] === '--release') await import('./matrix.mjs')
else run()

function run() {
  const started = performance.now()
  const args = process.argv.slice(2)
  const brief = args.includes('--brief')
  const selected = args.filter((v) => v !== '--brief')
  const names = selectGroups(selected)
  const requested = (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')
  const product = fingerprint(root)
  const data = {}
  for (const name of names) {
    const begin = performance.now()
    const run = spawnSync(process.execPath, ['tests/client/' + name + '.mjs'], {
      encoding: 'utf8',
      cwd: root,
      timeout: 300000,
      maxBuffer: 16 * 1024 * 1024,
    })
    const ms = Math.round(performance.now() - begin)
    if (run.error || run.status !== 0) {
      process.stderr.write(run.stderr)
      throw run.error ?? Error('Failed client case ' + name)
    }
    let result
    try {
      result = JSON.parse(run.stdout)
    } catch (cause) {
      throw new Error('Client test ' + name + ' did not return a JSON report', { cause })
    }
    if (!result.ok) throw Error('Invalid result ' + name)
    assert.deepEqual(fingerprint(root), product, 'Client artifacts changed while running ' + name)
    data[name] = { ...result, ms }
    const platform = name === 'catalogue' ? 'Go' : 'Wasm + Go'
    console.error('OK', name, ms + 'ms', result.results?.map((r) => r.name).join(' ') ?? platform)
  }
  const { rows, versions } = inspectRuns(data, names, requested)
  const ms = Math.round(performance.now() - started)
  if (brief) {
    console.log(
      JSON.stringify({
        ok: true,
        ms,
        site: product.site.slice(0, 16),
        groups: names.length,
        rows,
        browsers: Object.keys(versions),
      }),
    )
  } else console.log(JSON.stringify({ ok: true, ms, product, data }, null, 2))
}
