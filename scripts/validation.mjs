// Replay the originally reported truthiness error on exact bytes. Test
// valid alternate inputs against their own respective independent oracles.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { root } from '../node/paths.mjs'
const load = (name) => JSON.parse(readFileSync(root + 'scenarios/' + name + '.json'))
const rows = []
for (const [input, kind] of [
  [true],
  [false],
  [undefined],
  ['false', 'string'],
  [1, 'integer'],
  [null, 'null'],
  [0, 'integer'],
  [[], 'array'],
  [{}, 'object'],
]) {
  const source = load('lost-reply')
  source.steps[2].faults.drop = input
  if (input === false || input === undefined) source.expect = load('last-seat').expect
  const data = JSON.stringify(source)
  const row = { input: input === undefined ? '<missing>' : input, checks: [] }
  for (const target of ['native', 'wasm', 'both']) {
    const args = ['verify', '-', '--json', ...(target === 'both' ? [] : ['--target', target])]
    const child = spawnSync(root + 'kkwari', args, { input: data, encoding: 'utf8' })
    const { ok, reports, error, runs, effects } = JSON.parse(child.stdout)
    assert.equal(child.status, kind ? 1 : 0)
    assert.equal(ok, !kind)
    if (kind) {
      assert.deepEqual(error, {
        code: 'INVALID_TYPE',
        path: '$.steps[2].faults.drop',
        expected: 'boolean',
        actual: kind,
      })
      assert.equal(effects, 0)
      assert.equal(runs, 0)
    } else {
      assert.equal(runs, target === 'both' ? 6 : 3)
      assert.equal(reports[0].effects.filter((a) => a === 'reservation.confirm').length, 1)
      assert.equal(reports[0].effects.includes('reservation.status'), input === true)
    }
    row.checks.push({
      target,
      exit: child.status,
      ok,
      runs,
      effects: effects ?? reports[0].effects.length,
      error,
      requests: reports?.[0].effects,
    })
  }
  rows.push(row)
}
console.log(JSON.stringify({ date: new Date(), ok: true, rows }, null, 2))
