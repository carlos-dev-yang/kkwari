import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { costMedians, recount, summarize } from './report.mjs'

const read = name => JSON.parse(readFileSync(new URL('../../evidence/authoring/' + name + '.json', import.meta.url)))
test('add setup and independent grading per attempt before taking medians', () => {
  const costs = costMedians().filter(item => item.job !== 'ui')
  assert.deepEqual(costs.map(c => [c.job, c.arm, c.authorMs, c.withSetupMs, c.withSetupAndGradingMs]), [
    ['policy', 'js', 28389, 28437.5, 28783],
    ['policy', 'kkwari', 23795.5, 30988.5, 42460],
    ['feature', 'js', 24484.5, 24523, 24913],
    ['feature', 'kkwari', 32390.5, 39317, 52927],
  ])
})
test('the published numbers include all arms and repetitions', () => {
  const summary = summarize()
  assert.deepEqual(summary, read('summary'))
  assert.deepEqual(summary.rows.map(row => row.attempts), [4,4,4,4,4,4,4])
  assert.deepEqual(summary.merges.map(row => row.attempts), [4,4])
})
const bad = {
  'different task': r => { r.taskSha256 = r.archiveSha256 },
  'missing archive': r => { r.archiveSha256 = null },
  'unchecked edit': r => { Object.values(r.snapshots)[0]['engine/features/booklet/mod.rs'] += ' ' },
  'earlier finish': r => { r.events.at(-1).at = 0 },
  'copied first pass': r => { r.metrics.first = !r.metrics.first },
  'skipped refusal': r => { Object.values(r.outcomes)[0].observations-- },
  'false improvement': r => { r.metrics.elapsedMs-- },
  'different language': r => { r.arm = 'js' },
  'hidden file': r => { r.events.find(e => e.op === 'put').paths = ['engine/host.json'] },
}
for (const [reason, change] of Object.entries(bad)) {
  test('reject an altered record with ' + reason, () => {
    const record = read('runs/policy-kkwari-1')
    recount(record, 'policy', 'kkwari')
    change(record)
    assert.throws(() => recount(record, 'policy', 'kkwari'))
  })
}
