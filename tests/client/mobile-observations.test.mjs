// Independent requirements for the two native pauses and the WebView workflow.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inspectMobileLifecycle } from '../../scripts/client/mobile-observations.mjs'

function record() {
  return {
    phases: [
      'active',
      'started',
      'detached',
      'background',
      'active',
      'refreshed',
      'local',
      'ordered',
      'disconnected',
      'complete',
      'background',
      'active',
      'revoked',
    ],
    visibility: ['hidden', 'visible'],
    revocation: { visibility: ['hidden', 'visible', 'hidden', 'visible'] },
    total: 56000,
  }
}

test('a completed Android pause before the WebView starts is recorded separately', () => {
  for (const cycles of [0, 1, 2]) {
    const result = record()
    for (let i = 0; i < cycles; ++i) result.phases.unshift('active', 'background')
    const before = structuredClone(result)
    assert.equal(inspectMobileLifecycle(result, 'a34'), cycles)
    assert.deepEqual(result, before)
  }
})

test('the final foreground callback can follow the visible revoked view in a WKWebView', () => {
  const result = record()
  result.phases.splice(-2, 2, 'revoked', 'active')
  assert.equal(inspectMobileLifecycle(result, 'i18'), 0)
})

test('no unknown, incomplete or misordered marks before startup or inside the exercise', () => {
  for (const bad of [
    ['background', 'active'],
    ['active', 'background'],
    ['active', 'background', 'background', 'active'],
    ['active', 'detached', 'active'],
    ['failed'],
    [true],
    ['active', 'started'],
  ]) {
    const result = record()
    result.phases.splice(0, 1, ...bad)
    assert.throws(() => inspectMobileLifecycle(result, 'a34'), /mobile/)
  }
  const extra = record()
  extra.phases.splice(2, 0, 'background', 'active')
  assert.throws(() => inspectMobileLifecycle(extra, 'a34'), /mobile/)
  const repeated = record()
  repeated.phases.unshift('active', 'background')
  assert.throws(() => inspectMobileLifecycle(repeated, 'i27'), /mobile/)
})

test('a complete startup cycle cannot substitute for any of the required exercise steps', () => {
  for (let i = 1; i < record().phases.length; ++i) {
    const current = record()
    const [step] = current.phases.splice(i, 1)
    current.phases.unshift('active', 'background')
    assert.throws(() => inspectMobileLifecycle(current, 'a34'), /mobile/, step)
  }
  const late = record()
  late.phases.splice(4, 2, 'refreshed', 'active')
  assert.throws(() => inspectMobileLifecycle(late, 'a36'), /mobile/)
})

test('the first return must show the new amount and the same visibility history as revocation', () => {
  for (const alter of [
    (r) => {
      r.visibility = []
    },
    (r) => {
      r.visibility = ['visible', 'hidden']
    },
    (r) => {
      r.revocation.visibility.shift()
    },
    (r) => {
      r.revocation.visibility.unshift('hidden')
    },
    (r) => {
      r.total = 31000
    },
    (r) => {
      r.total = '56000'
    },
  ]) {
    const current = record()
    alter(current)
    assert.throws(() => inspectMobileLifecycle(current, 'a36'), /mobile/)
  }
})
