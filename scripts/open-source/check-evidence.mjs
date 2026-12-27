import { readdirSync, readFileSync as read, writeFileSync as write, mkdtempSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
// Check an independent set of corruptions against the actual release reader.
// A mismatch in the reviewed index must not be the reason for a rejection.
// Never write into the source, even when invoked outside the repository.
const root = fileURLToPath(new URL('../../', import.meta.url))
const [input, ...rest] = process.argv.slice(2)
assert.ok(
  rest.length === 0 && input !== '',
  'Usage: node scripts/open-source/check-evidence.mjs [observations]',
)
const source = input === undefined ? join(root, 'evidence/client-current') : resolve(input)
const dir = mkdtempSync(join(tmpdir(), 'kkwari-release-negatives-'))
const tests = []
const invoke = () =>
  spawnSync(process.execPath, ['scripts/client/evidence.mjs', '--print-index', dir], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    timeout: 30000,
  })
function reject(key, tag, fn, pattern) {
  const file = join(dir, key + '.json'),
    original = read(file)
  try {
    const copy = JSON.parse(original)
    fn(copy)
    write(file, JSON.stringify(copy))
    const run = invoke()
    assert.equal(run.status, 1, tag + ': unexpected exit ' + run.status)
    assert.match(run.stderr, pattern, tag + ': ' + run.stderr.slice(0, 270))
    tests.push(tag)
  } finally {
    write(file, original)
  }
}
try {
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    if (!entry.name.endsWith('.json') || entry.name === 'index.json') continue
    assert.ok(entry.isFile(), 'Expected a regular JSON observation')
    write(join(dir, entry.name), read(join(source, entry.name)), { flag: 'wx' })
  }
  const first = invoke()
  assert.equal(first.status, 0, first.stderr.slice(0, 370))
  const stamp = JSON.parse(first.stdout)
  if (input === undefined)
    assert.deepEqual(
      JSON.parse(read(join(source, 'index.json'))),
      stamp,
      'Current observations differ from the reviewed index',
    )
  const trial = (m, name) => m.results[0].data[name].results[0]
  for (const [tag, change] of [
    ['duplicate second owner', (x) => (x.duplicate = 'OK')],
    ['entered getter', (x) => (x.getterReads = 1)],
    ['double adjustment', (x) => x.actions['PUT /v1/cart']++],
    ['late query after grant loss', (x) => (x.requestsAfterEnd = 1)],
    ['confirmed receipt still current', (x) => (x.after.current = true)],
    ['missing confirmed receipt', (x) => (x.after.accepted = false)],
    ['same namespace twice', (x) => (x.distinct = false)],
    ['different port', (x) => (x.samePort = false)],
    ['revoked permission mislabelled', (x) => (x.results[0] = 'CLOSED')],
  ])
    reject('matrix', tag, (m) => change(trial(m, 'sdk-compat').outcomes[1]), /sdk-compat/)
  reject(
    'matrix',
    'regressed offline display',
    (m) => (trial(m, 'restart').connectivity[1].online = 'true'),
    /A Worker can stay alive/,
  )
  reject(
    'matrix',
    'late old reader message',
    (m) => (trial(m, 'lifetime').retired.messages = 1),
    /lifetime messages/,
  )
  reject(
    'matrix',
    'wrong reason after revocation',
    (m) => (trial(m, 'lifetime').retired.attempts[2] = 'CLOSED'),
    /lifetime attempts/,
  )
  reject('matrix', 'Firefox isolation mislabeled', (m) => (m.results[2].isolated = false), /firefox isolated/)
  reject('quality', 'stale source', (m) => (m.source = 'previous'), /quality gate on this source/)
  reject('quality', 'mixed run', (m) => (m.matrix.digest = 'different'), /Quality and browser results/)
  reject('quality', 'skipped schedule', (m) => m.ownership.schedules--, /Each ownership schedule/)
  reject('quality', 'send during cleanup', (m) => m.ownership.sends++, /Each ownership schedule/)
  reject('repro', 'different Go executable', (m) => (m.rebuilt[1].go = 'old'), /deep-equal/)
  reject(
    'mutation',
    'other mutation source',
    (m) => (m.source = 'different'),
    /Mutation probes used a different source/,
  )
  reject(
    'growth',
    'unexpected compiler calls',
    (m) => (m.source[2].client.compiled = 100),
    /Invalid growth.json/,
  )
  reject('change', 'mixed compression', (m) => (m.machine.zlib = 'old'), /Invalid change.json/)
  reject(
    'comparison',
    'confirmation switched',
    (m) => (m.runs.find((r) => r.mode === 'other').storage.confirmedPosition = 2),
    /Expected the original order/,
  )
  reject(
    'comparison',
    'wrong saved price',
    (m) => m.runs[0].storage.amountsKrw[0]--,
    /Expected the original order/,
  )
  reject(
    'nav-tabs',
    'undisclosed window mode',
    (x) => (x.noWindowAnimation = false),
    /specified WebKit window mode/,
  )
  reject('system-tabs', 'missing system engine', (x) => x.engines--, /independent system WebKit navigations/)
  reject('system-tabs', 'duplicate store read', (x) => x.reads++, /independent system WebKit navigations/)
  reject('system-tabs', 'unexpected store write', (x) => x.writes++, /independent system WebKit navigations/)
  reject('comparison', 'unexpected aborted order', (x) => x.runs[0].after200.push('/v1/orders'), /after HTTP 200/)
  for (const [tag, change] of [
    ['failed before mobile launch', (x) => x.phases.unshift('failed')],
    ['paused at launch', (x) => x.phases.splice(x.phases.indexOf('started'), 0, 'active', 'background')],
    ['another start', (x) => x.phases.push('started')],
    ['no first foreground', (x) => x.phases.splice(x.phases.indexOf('refreshed') - 1, 1)],
    ['no final foreground', (x) => x.phases.splice(x.phases.lastIndexOf('active'), 1)],
    ['old visible amount', (x) => (x.total = 31000)],
    ['missing page visibility', (x) => (x.visibility = [])],
    ['missing second return', (x) => x.revocation.visibility.pop()],
    ['untyped session count', (x) => (x.revocation.sessionChecks = '1')],
  ])
    reject('mobile-a34', tag, change, /mobile (?:a34|session)/)
  const last = invoke()
  assert.equal(last.status, 0)
  assert.equal(last.stdout, first.stdout)
  console.log(JSON.stringify({ ok: true, source: stamp.source, count: tests.length, tests }, null, 2))
} finally {
  rmSync(dir, { recursive: true, force: true })
}
