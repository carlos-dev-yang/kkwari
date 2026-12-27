import assert from 'node:assert/strict'

// Android records native onResume/onStop immediately. The WebView reports
// "started" only after navigation, when the page probe can actually run.
export function inspectMobileLifecycle({ phases, visibility, revocation, total }, key) {
  const label = 'mobile ' + key + ': '
  assert.ok(Array.isArray(phases), label + 'missing phases')
  const start = phases.indexOf('started')
  assert.ok(start >= 0, label + 'missing start')
  let paused = false
  let cycles = 0
  for (let i = 0; i < start; ++i) {
    if (phases[i] === 'active') {
      if (paused) ++cycles
      paused = false
    } else {
      assert.ok(
        key.startsWith('a') && phases[i] === 'background' && phases[i - 1] === 'active',
        label + 'unexpected mark before start',
      )
      paused = true
    }
  }
  assert.ok(!paused, label + 'still in background at start')

  const run = phases.slice(start)
  assert.deepEqual(
    run.filter((s) => s !== 'active'),
    [
      'started',
      'detached',
      'background',
      'refreshed',
      'local',
      'ordered',
      'disconnected',
      'complete',
      'background',
      'revoked',
    ],
    label + 'workflow order',
  )
  const first = run.indexOf('background')
  const second = run.lastIndexOf('background')
  assert.ok(run.slice(first + 1, run.indexOf('refreshed')).includes('active'), label + 'missing first resume')
  // On iOS the WebView can report revocation before sceneDidBecomeActive.
  assert.ok(run.slice(second + 1).includes('active'), label + 'missing second resume')
  assert.equal(total, 56000, label + 'refreshed amount')
  assert.deepEqual(visibility, ['hidden', 'visible'], label + 'first visibility change')
  assert.deepEqual(
    revocation.visibility,
    [...visibility, 'hidden', 'visible'],
    label + 'second visibility change',
  )
  return cycles
}
