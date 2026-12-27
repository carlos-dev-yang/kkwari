import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync } from 'node:fs'
import { proofs, release, headlessGroups, selectGroups } from '../../scripts/client/groups.mjs'

test('release and focused runners use the same groups and reject unsafe or duplicate names', () => {
  assert.deepEqual(selectGroups([]), proofs)
  assert.deepEqual(selectGroups(['terms', 'offline']), ['terms', 'offline'])
  for (const name of ['headless', 'terms', 'boot', 'offline', 'handoff']) assert.ok(proofs.includes(name))
  assert.deepEqual(selectGroups(release), release)
  assert.ok(proofs.includes('author-consumer'))
  assert.deepEqual(headlessGroups, ['headless', 'history-query', 'catalogue'])
  for (const name of ['latency', 'silence', 'kit', 'idle', 'compatibility']) {
    assert.ok(!proofs.includes(name))
    assert.deepEqual(selectGroups([name]), [name])
  }
  for (const name of release) assert.ok(existsSync(new URL(name + '.mjs', import.meta.url)), name)
  for (const bad of [['boot', 'boot'], ['../test'], ['missing'], ['boot', '']])
    assert.throws(() => selectGroups(bad))
})
