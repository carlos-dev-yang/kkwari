// The independent, predeclared expected differences are in README.ko.md.
// Work in a disposable project. Never derive expectations from command results.
import assert from 'node:assert/strict'
import { disposable } from '../../scripts/disposable.mjs'
import { distribution, machine } from '../../scripts/stats.mjs'
const probes = [
  [
    'market',
    'free',
    'line_krw: p.unit_krw * p.quantity,',
    'line_krw: p.unit_krw,',
    'storefront.products[0].lineKrw',
    56000,
    28000,
  ],
  [
    'market',
    'order',
    'can_cancel: o.stage == Stage::Ordered',
    'can_cancel: o.stage != Stage::Ordered',
    'storefront.orders[0].canCancel',
    false,
    true,
  ],
  [
    'pulse',
    'read',
    'request_count: samples.iter().map',
    'request_count: samples.iter().take(1).map',
    'report.requestCount',
    7,
    3,
  ],
  [
    'pulse',
    'read',
    'action_count: samples.iter().map(|s| s.interactions)',
    'action_count: samples.iter().map(|s| s.requests)',
    'report.actionCount',
    2,
    7,
  ],
  ['social', 'read', 'can_delete: p.mine', 'can_delete: !p.mine', 'timeline.posts[0].canDelete', true, false],
  ['social', 'read', 'liked: p.liked', 'liked: p.mine', 'timeline.posts[0].liked', false, true],
]
const copy = disposable()
const { kkwari, run, read, write } = copy
const results = []
try {
  for (const [id, name, before, after, field, correct, broken] of probes) {
    const packet = run('./kkwari', ['context', id, '--case', name])
    assert.equal(packet.status, 0)
    const { sourceBytes, sources } = JSON.parse(packet.stdout)
    const path = 'engine/features/' + id + '/mod.rs'
    const code = read(path)
    assert.equal(sources['mod.rs'], code)
    assert.equal(code.split(before).length, 2)
    const only = Object.keys(sources)
    assert.deepEqual(
      only.filter((f) => f.startsWith('cases/')),
      ['cases/' + name + '.json'],
    )
    const base = kkwari('check', id, '--case', name)
    assert.equal(base.status, 0)
    assert.equal(base.data.runs, 3)
    let test
    try {
      write(path, code.replace(before, after))
      test = kkwari('check', id, '--case', name)
    } finally {
      write(path, code)
    }
    const row = test.data.reports?.find((item) => !item.ok)
    assert.equal(test.status, 1, field + ' escaped')
    assert.equal(row?.file, id + '/' + name, JSON.stringify(test.data.error ?? row?.error))
    assert.deepEqual(
      [row.diff?.path, row.diff?.expected, row.diff?.actual],
      ['$.expect.' + field, correct, broken],
    )
    assert.equal(row.runs, 3)
    assert.deepEqual(row.mismatches, [])
    const fix = kkwari('check', id)
    assert.equal(fix.status, 0, field + ' was not repaired')
    assert.equal(fix.data.runs, fix.data.cases * 3)
    assert.equal(run('./kkwari', ['context', id, '--case', name]).stdout, packet.stdout)
    results.push({
      id,
      name,
      only,
      sourceBytes,
      contextBytes: Buffer.byteLength(packet.stdout),
      changed: path,
      baselineMs: base.ms,
      detectMs: test.ms,
      runs: row.runs,
      disagreements: row.mismatches.length,
      firstDifference: row.diff,
      restoredMs: fix.ms,
      restoredCases: fix.data.cases,
    })
  }
  console.log(
    JSON.stringify(
      {
        ok: true,
        machine: machine(),
        results,
        detect: distribution(results.map((r) => r.detectMs)),
        restore: distribution(results.map((r) => r.restoredMs)),
      },
      null,
      2,
    ),
  )
} finally {
  copy.close()
}
