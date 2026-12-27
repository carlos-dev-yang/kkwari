// Optional. Only the app created in this run is ever edited, then removed.
// The independent free-shipping case must catch one extra won before a build
// can replace the last working client. Timings are observations, not limits.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

const dir = mkdtempSync(join(tmpdir(), 'kkwari · club costs '))
const app = join(dir, 'Print Club')
const cli = join(app, 'node_modules/.bin/kkwari')
const dist = join(app, 'dist/kkwari')
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')

function run(label, tool, args, status = 0) {
  const start = performance.now()
  const result = spawnSync(tool, args, {
    cwd: tool === cli ? app : import.meta.dirname,
    timeout: 240000,
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  })
  const ms = Math.round(performance.now() - start)
  assert.ifError(result.error)
  assert.equal(result.status, status, (result.stderr || result.stdout).slice(0, 700))
  const report = JSON.parse(result.stdout)
  assert.equal(report.ok, status === 0)
  console.error(label, ms + 'ms', report.error?.path ?? '')
  return { ms, report }
}

// Count each regular file once. Cargo uses hard links in its build cache.
function files(root) {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
}

function size(root) {
  const seen = new Set()
  let bytes = 0
  for (const file of files(root)) {
    const stat = statSync(file, { bigint: true })
    const key = String(stat.dev) + '/' + stat.ino
    if (!seen.has(key)) bytes += Number(stat.size)
    seen.add(key)
  }
  return bytes
}

const snapshot = () => files(dist).map((file) => [file, hash(readFileSync(file))])
const cache = () => size(join(app, '.kkwari'))
const repeat = (op) => Array.from({ length: 3 }, op)
const focus = ['check', 'market', '--case', 'free', '--brief']

function build(changed) {
  const { ms, report } = run('build', cli, ['build', '--brief'])
  assert.equal(report.changed, changed)
  assert.equal(report.runs, 204)
  assert.equal(report.wasmSha256, hash(readFileSync(join(dist, 'engine.wasm'))))
  return { ms, nativeMs: report.nativeMs, wasmMs: report.wasmMs, cacheBytes: cache() }
}

try {
  const { ms, report } = run('assemble', process.execPath, ['isolated.mjs', '--output', app])
  const { archive, check, build: first } = report
  assert.equal(check.runs, 102)
  assert.equal(first.runs, 204)
  const initial = snapshot()
  const wasm = readFileSync(join(dist, 'engine.wasm'))
  assert.equal(hash(wasm), first.wasmSha256)
  const { sourceBytes, sources } = run('context', cli, ['context', 'market', '--case', 'free']).report
  const cold = {
    assembleMs: ms,
    checkMs: check.elapsedMs,
    buildMs: first.elapsedMs,
    wasmMs: first.wasmMs,
    cacheBytes: cache(),
    distBytes: size(dist),
    wasmBytes: wasm.length,
    gzip9Bytes: gzipSync(wasm, { level: 9 }).length,
  }
  const warm = {
    firstFocusMs: run('switch all to one', cli, focus).ms,
    caseMs: repeat(() => run('one case', cli, focus).ms),
    marketMs: repeat(() => run('one module', cli, ['check', 'market', '--brief']).ms),
    returnToAllMs: run('switch one to all', cli, ['check', '--brief']).ms,
    allMs: repeat(() => run('all', cli, ['check', '--brief']).ms),
    build: repeat(() => build(false)),
  }
  const rule = join(app, 'engine/features/market/mod.rs')
  const original = readFileSync(rule, 'utf8')
  const sum = 'self.subtotal() + self.shipping()'
  assert.equal(original.split(sum).length, 2)
  assert.equal(JSON.parse(sources['cases/free.json']).expect.storefront.totalKrw, 56000)
  writeFileSync(rule, original.replace(sum, sum + ' + 1'))
  const failed = run('extra won', cli, focus, 1)
  assert.equal(failed.report.error.file, 'market/free')
  assert.equal(failed.report.error.path, '$.expect.storefront.totalKrw')
  const refused = run('refuse build', cli, ['build', '--brief'], 1)
  assert.match(refused.report.error.file, /^market\//)
  assert.deepEqual(snapshot(), initial)
  writeFileSync(rule, original)

  // Specify progressively lower purchase limits. For the extra case alone,
  // provide ten prints so the real limit cannot be masked by low stock.
  // The complete builds still run the 34 unmodified independent cases.
  const fixture = join(app, 'engine/features/market/fixture.mjs')
  const limitFile = join(app, 'engine/features/market/cases/limit.json')
  const ordinary = readFileSync(fixture, 'utf8')
  const stocked = ordinary.replace('available: 2,', 'available: 10,')
  assert.notEqual(ordinary, stocked)
  const limitCase = ['check', 'market', '--case', 'limit', '--brief']
  const add = { action: 'market.adjust', input: { sku: 'blue', direction: 'add' } }
  assert.equal(original.split('.available.min(10)').length, 2)
  const edits = []
  for (const limit of [5, 4, 3]) {
    writeFileSync(fixture, stocked)
    writeFileSync(
      limitFile,
      JSON.stringify({
        name: 'The item above the limit must never reach the server',
        scope: 'review',
        steps: [
          { action: 'market.read', input: {} },
          ...Array(limit).fill(add),
          { ...add, reject: 'NOT_ALLOWED' },
        ],
        expect: {
          phases: [
            'blank',
            'marketLoading',
            'marketReady',
            ...Array(limit).fill(['marketSaving', 'marketReady']).flat(),
            'marketReady',
          ],
          effects: ['market.read', ...Array(limit).fill('market.adjust')],
          marketOrders: 0,
        },
      }),
      { flag: 'wx' },
    )
    const before = run('previous limit', cli, limitCase, 1)
    assert.equal(before.report.error.path, '$.steps[' + (limit + 1) + '].reject')
    writeFileSync(rule, original.replace('.available.min(10)', '.available.min(' + limit + ')'))
    const one = run('new limit', cli, limitCase)
    assert.equal(one.report.runs, 3)
    rmSync(limitFile)
    writeFileSync(fixture, ordinary)
    edits.push({ limit, rejectedMs: before.ms, caseMs: one.ms, build: build(true) })
  }
  writeFileSync(rule, original)
  const restored = build(true)
  assert.deepEqual(snapshot(), initial)
  console.log(
    JSON.stringify({
      ok: true,
      platform: process.platform,
      arch: process.arch,
      node: process.version,
      archive,
      context: { sourceBytes, files: Object.keys(sources) },
      cold,
      warm,
      failure: {
        caseMs: failed.ms,
        buildMs: refused.ms,
        path: failed.report.error.path,
        preserved: true,
      },
      edits,
      restored,
    }),
  )
} finally {
  rmSync(dir, { recursive: true, force: true })
}
