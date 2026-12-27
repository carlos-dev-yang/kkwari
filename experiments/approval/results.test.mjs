import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { recount, summary } from './study.mjs'

const read = path => JSON.parse(readFileSync(new URL('../../evidence/approval/' + path, import.meta.url)))
test('eight authors and nine graded versions agree with the frozen results', () => {
  const info = summary()
  assert.deepEqual(info, read('summary.json'))
  assert.equal(info.runs.length, 8)
  assert.deepEqual(info.groups.map(g => [g.arm, g.first, g.final]), [['controller', 4, 4], ['screen', 4, 4]])
  const success = { pass: true, orderAttempts: 1, storedOrders: 1,
    staleAttempts: 0, amountsKrw: [31000], pageErrors: 0, pageRequests: 0 }
  for (const { name, metrics } of info.runs) {
    const trial = read('runs/' + name)
    const versions = name === 'controller-1.json' ? 2 : 1
    assert.equal(metrics.checks, versions)
    assert.equal(metrics.writes, versions)
    assert.equal(metrics.publicFailures, 0)
    for (const event of trial.events.filter(e => e.op === 'check'))
      assert.deepEqual(event.public, { ...success, observations: 6 })
    assert.equal(Object.keys(trial.outcomes).length, versions)
    for (const { ms, ...o } of Object.values(trial.outcomes))
      assert.deepEqual(o, { ...success, observations: 19 })
  }
})

for (const [label, change] of Object.entries({
  'stale traffic': (r, o) => o.staleAttempts++,
  'duplicate order': (r, o) => o.storedOrders++,
  'wrong amount': (r, o) => { o.amountsKrw = [31001] },
  'changed observation count': (r, o) => o.observations--,
  'missing final display observation': r => Object.values(r.outcomes)[1].observations--,
  'offset page errors': (r, o) => { o.pageRequests = 1; o.pageErrors = -1 },
  'missing order attempt in public check': r => r.events[2].public.orderAttempts--,
  'wrong amount in public check': r => r.events[2].public.amountsKrw[0]++,
  'missing public observation': r => r.events[2].public.observations--,
  'changed task text': r => { r.taskSha256 = '0'.repeat(64) },
  'wrong prompt size': r => r.events[0].returned++,
  'wrong code': r => { r.submissions[r.events.at(-1).submission] += ' ' },
  'wrong input length': r => r.events[1].bytes++,
  'non-boolean success': r => { r.events.at(-1).ok = 'false' },
  'lost first check': r => { r.events.splice(2, 1) },
  'unsubmitted outcome': (r, o) => { r.outcomes['0'.repeat(64)] = o },
  'unknown event': r => { r.events.splice(1, 0, { op: 'execute', ok: true, at: 0, returned: 0 }) },
})) {
  test('reject ' + label, () => {
    const record = read('runs/controller-1.json')
    change(record, Object.values(record.outcomes)[0])
    assert.throws(() => recount(record))
  })
}

test('a failed first version remains distinct from a passing final version', () => {
  const trial = read('runs/controller-1.json')
  Object.assign(Object.values(trial.outcomes)[0], { pass: false, stage: 'detached-approval',
    staleAttempts: 1, observations: 8 })
  const metrics = recount(trial)
  assert.equal(metrics.first, false)
  assert.equal(metrics.final, true)
})
