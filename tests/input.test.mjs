import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { root } from '../node/cores.mjs'

const original = readFileSync(root + 'scenarios/lost-reply.json', 'utf8')
function check(raw) {
  const child = spawnSync(root + 'kkwari', ['verify', '-', '--json'], { input: raw, encoding: 'utf8' })
  return { status: child.status, ...JSON.parse(child.stdout) }
}

test('an unknown quantity direction is rejected at the input field before a valid earlier step', () => {
  const sample = JSON.parse(readFileSync(root + 'engine/features/market/cases/free.json', 'utf8'))
  for (const [value, code] of [['plus', 'INVALID_ENUM'], [1, 'INVALID_TYPE'], [true, 'INVALID_TYPE']]) {
    sample.steps[2].input.direction = value
    const result = check(JSON.stringify(sample))
    assert.equal(result.status, 1)
    assert.equal(result.error.path, '$.steps[2].input.direction')
    assert.equal(result.error.code, code)
    assert.deepEqual([result.runs, result.effects], [0, 0])
  }
})

test('invalid fault types are refused before the first command or external effect', () => {
  for (const [value, kind] of [
    ['false', 'string'],
    [1, 'integer'],
    [null, 'null'],
    [{}, 'object'],
    [[], 'array'],
  ]) {
    const s = JSON.parse(original)
    s.steps[2].faults.drop = value
    const out = check(JSON.stringify(s))
    assert.equal(out.status, 1)
    assert.equal(out.runs, 0)
    assert.equal(out.effects, 0)
    assert.deepEqual(out.error, {
      code: 'INVALID_TYPE',
      path: '$.steps[2].faults.drop',
      expected: 'boolean',
      actual: kind,
    })
  }
})

test('missing, true and false are distinct from invalid values', () => {
  assert.equal(check(original).ok, true)
  const s = JSON.parse(original)
  s.steps[2].faults.drop = false
  const falseWithOldExpect = check(JSON.stringify(s))
  assert.equal(falseWithOldExpect.status, 1)
  assert.ok(falseWithOldExpect.runs > 0)
  s.expect = JSON.parse(readFileSync(root + 'scenarios/last-seat.json')).expect
  assert.equal(check(JSON.stringify(s)).ok, true)
  delete s.steps[2].faults.drop
  assert.equal(check(JSON.stringify(s)).ok, true)
})

test('duplicate keys and loss of integer precision are caught before parsing in JS', () => {
  for (const [raw, path] of [
    [original.replace('"drop": true', '"drop": false, "dro\\u0070": true'), '$.steps[2].faults.drop'],
    [original.replace('"quantity": 1', '"quantity": 1.000000000000000001'), '$.steps[1].input.quantity'],
    [
      original.replace('"drop": true', '"drop": true, "elapseMs": 9007199254740993'),
      '$.steps[2].faults.elapseMs',
    ],
  ]) {
    const report = check(raw)
    assert.equal(report.status, 1)
    assert.equal(report.runs, 0)
    assert.equal(report.error.path, path)
  }
})
