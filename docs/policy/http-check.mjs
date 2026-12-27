// A second language exercises the transport. The server is always a private,
// temporary demo on random loopback ports. No caller-supplied origin is used.
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { root } from '../../node/paths.mjs'
import task from './http-task.json' with { type: 'json' }
import publication from '../../tests/publication/expect.json' with { type: 'json' }

const sha = createHash('sha256')
const files = [
  'docs/check-publication.py',
  'docs/policy/http-check.mjs',
  'docs/policy/http-task.json',
  'docs/policy/http-runner.py',
  'docs/policy/reader.py',
  'tests/publication/expect.json',
  'tests/controller/expected.json',
]
for (const file of files)
  sha
    .update(file + '\0')
    .update(readFileSync(root + file))
    .update('\0')
const harness = sha.digest('hex')
const { source } = JSON.parse(execFileSync(process.execPath, [root + 'scripts/evidence.mjs', '--check']))
const saved = process.argv[2] === '--check'
const report = saved
  ? JSON.parse(readFileSync(root + 'evidence/controller-http.json'))
  : {
      date: new Date(),
      python: execFileSync('python3', ['--version'], { encoding: 'utf8' }).trim(),
      source,
      harness,
      ok: true,
      targets: {},
    }
assert.equal(report.source, source)
assert.equal(report.harness, harness)
assert.equal(report.ok, true)
for (const target of ['native', 'wasm']) {
  if (!saved) {
    const { demo } = await import('../../examples/readers/demo.mjs')
    const app = await demo({ target })
    try {
      const result = await new Promise((resolve, reject) => {
        const child = execFile(
          'python3',
          ['-B', root + 'docs/policy/http-runner.py'],
          { timeout: 90000 },
          (err, stdout, stderr) => (err ? reject(err) : stderr ? reject(new Error(stderr)) : resolve(stdout)),
        )
        child.stdin.end(JSON.stringify(app.urls))
      })
      const calls = Object.values(app.calls).flat()
      const writes = Object.fromEntries(
        Object.keys(task.writeCalls).map((k) => [k, calls.filter((v) => v.action === k).length]),
      )
      report.targets[target] = { ...JSON.parse(result), writes }
    } finally {
      await app.close()
    }
  }
  const { stages, stale, pins, writes, receiptVerified } = report.targets[target]
  assert.equal(receiptVerified, true)
  assert.deepEqual(writes, task.writeCalls)
  assert.deepEqual(
    stages.map(({ name, published, saved }) => ({ name, published, saved })),
    task.stages,
  )
  for (const r of stages) {
    assert.deepEqual(Object.keys(r.revisions).sort(), publication.pages)
    for (const revision of Object.values(r.revisions)) assert.match(revision, /^[0-9a-f]{64}$/)
    assert.equal(r.agents, publication.agents.length)
    assert.equal(r.gets, 1 + publication.pages.length * (r.agents + 2))
    assert.equal(new Set(r.rejected).size, 8)
    assert.equal(r.fields, 36)
  }
  const [initial, raised, held, reverted] = stages.map((s) => s.revisions)
  assert.deepEqual(raised, held)
  assert.deepEqual(initial, reverted)
  assert.deepEqual(
    Object.keys(initial)
      .filter((k) => initial[k] !== raised[k])
      .sort(),
    task.changed,
  )
  const edits = ['repriced', 'reverted']
  assert.deepEqual(
    stale,
    edits.map((stage) => ({ stage, status: 409, error: 'STALE_VIEW' })),
  )
  assert.deepEqual(
    pins,
    edits.flatMap((stage) => task.changed.map((path) => ({ stage, path, status: 409 }))),
  )
}
if (saved) console.log('Verified independent HTTP checks for native and Wasm.')
else console.log(JSON.stringify(report, null, 2))
