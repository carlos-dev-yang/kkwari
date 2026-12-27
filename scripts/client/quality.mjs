// Full integration gate. A pass requires each command to exit successfully.
// Collect counters from the runners. Do not infer cases from the file tree.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { root } from '../../node/paths.mjs'
import { machine } from '../stats.mjs'
import { fingerprint } from './fingerprint.mjs'
import { proofs } from './groups.mjs'
import { inspectMatrix, inspectRuns } from './observations.mjs'
import { source } from './source.mjs'

const [mode, destination, ...extra] = process.argv.slice(2)
if (mode !== undefined && (mode !== '--release' || !destination || extra.length))
  throw Error('Usage: node scripts/client/quality.mjs [--release new-matrix.json]')
if (destination && existsSync(destination)) throw Error('Choose a new file for the browser matrix')
const input = source()
const env = { ...process.env, KKWARI_BROWSERS: 'chromium', NO_COLOR: '1' }
for (const key of ['KKWARI_PUBLIC_ENDPOINT', 'KKWARI_PUBLIC_TOKEN', 'KKWARI_SCREENSHOTS', 'FORCE_COLOR'])
  delete env[key]
const timings = {}
function execute(command, ...args) {
  const key = [command === process.execPath ? 'node' : command, ...args].join(' ')
  const start = performance.now()
  const output = execFileSync(command, args, {
    encoding: 'utf8',
    cwd: root,
    env,
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 64 * 1024 * 1024,
  })
  timings[key] = Math.round(performance.now() - start)
  console.error(key, timings[key], 'ms')
  return output
}
const focused = ['market', 'pulse', 'social', 'gallery', undefined].map((id) =>
  JSON.parse(execute('./kkwari', 'check', ...(id ? [id] : []), '--brief')),
)
const publication = JSON.parse(execute('./kkwari', 'docs', 'check', '--brief'))
const authoring = destination
  ? JSON.parse(execute(process.execPath, 'tests/client/author-isolation.mjs'))
  : undefined
const ownership = destination
  ? JSON.parse(execute(process.execPath, 'experiments/ownership/verify.mjs'))
  : undefined
execute('npm', 'run', 'test:go:race')
// The release matrix already contains all regular browser and headless
// groups. Run it inside verify so the full check only builds the app once.
if (!destination) execute('npm', 'run', 'test:client:focused')
const log = execute('npm', 'run', 'verify', ...(destination
  ? ['--', '--release', '--details', '--isolated-firefox']
  : []))
const node = (name) => Number(log.match(new RegExp('^(?:#|ℹ) ' + name + ' (\\d+)', 'm'))?.[1])
const count = node('tests')
assert.ok(count > 0 && node('pass') === count && node('fail') === 0)
const rust = Array.from(log.matchAll(/^test result: ok\. (\d+) passed; 0 failed/gm), (m) => Number(m[1]))
assert.ok(rust.length)
const [, scenarios, comparisons] = log.match(/^(\d+) scenarios · (\d+) comparisons · native \+ wasm/m)
const last = log.lastIndexOf('\n{\n')
assert.ok(last >= 0, 'Missing client verification results')
const result = JSON.parse(log.slice(last))
const { ok, product, data, ms } = result
assert.equal(ok, true)
assert.deepEqual(product, fingerprint(root))
const stream = readFileSync(root + 'dist/kkwari-stream.mjs')
assert.equal(source(), input, 'Inputs changed during verification')
let coverage
if (destination) {
  const { rows, groups, engines } = inspectMatrix(result)
  const bytes = JSON.stringify(result, null, 2) + '\n'
  const digest = createHash('sha256').update(bytes).digest('hex')
  writeFileSync(destination, bytes, { flag: 'wx' })
  coverage = { matrix: { digest, groups, rows, ms, engines: engines.map((r) => r.name) } }
} else {
  const { rows, versions } = inspectRuns(data, proofs, ['chromium'])
  coverage = { repeat: { name: 'chromium', version: versions.chromium, groups: proofs, ms, rows } }
}
console.log(
  JSON.stringify({
    ok: true,
    source: input,
    created: new Date(),
    machine: machine(),
    product,
    timings,
    focused,
    publication,
    authoring,
    ownership,
    streamClient: { file: 'kkwari-stream.mjs', bytes: stream.length, gzip9: gzipSync(stream, { level: 9 }).length },
    goRace: true,
    node: count,
    rust: rust.reduce((a, b) => a + b, 0),
    failed: node('fail'),
    cases: Number(scenarios),
    comparisons: Number(comparisons),
    ...coverage,
  }),
)
