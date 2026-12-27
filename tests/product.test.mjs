import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFile, execFileSync, spawnSync } from 'node:child_process'
import { promisify } from 'node:util'
import { fixtures } from '../backend/router.mjs'
import { requireCases } from '../node/checker.mjs'
import { names, load, verify, recoveryDifference } from '../node/scenarios.mjs'
import { validate } from '../node/guard.mjs'
import { engines, manifest, root } from '../node/cores.mjs'
import { openLab } from '../node/lab.mjs'
import { start } from '../server/main.mjs'
import { assertWire } from '../runtime/host.mjs'
const pool = engines()
after(() => pool.close())
const cli = root + 'kkwari'

test('one feature tool discovery is small and cannot expose the review surface', () => {
  const out = JSON.parse(execFileSync(cli, ['tools', '--module', 'vote']))
  assert.deepEqual(
    out.tools.map((t) => t.name),
    ['vote_select'],
  )
  const bytes = JSON.stringify(out)
  assert.doesNotMatch(bytes, /workshop|reservation|edition|requestId|vote[._]submit|review|votesUsed/)
  assert.equal(spawnSync(cli, ['tools', '--module', 'other']).status, 1)
  const cmd = ['initialize', 'notifications/initialized', 'tools/list', 'tools/call', 'tools/call'].map(
    (method, id) => ({
      jsonrpc: '2.0',
      method,
      ...(id === 1 ? {} : { id }),
      params: [
        { protocolVersion: '2025-11-25', clientInfo: { name: 'test', version: '1' }, capabilities: {} },
        {},
        {},
        { name: 'edition_quote', arguments: { copies: 2, inks: 1 } },
        { name: 'vote_select', arguments: { pollId: 'open', candidateId: 'green' } },
      ][id],
    }),
  )
  const lines = execFileSync(cli, ['mcp', '--module', 'vote'], {
    input: cmd.map((m) => JSON.stringify(m)).join('\n') + '\n',
    encoding: 'utf8',
  })
  const replies = lines
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.deepEqual(replies[1].result, out)
  assert.equal(replies[2].error.code, -32602)
  assert.equal(replies[3].result.structuredContent.phase, 'voteSelected')
  assert.deepEqual(replies[3].result.structuredContent.actions, ['vote.select'])
})

test('Rust validates the mock at its public entrance, including direct settings and stats', () => {
  for (const member of ['false', 1, null, [], {}])
    assert.throws(() => fixtures('review', { member }), { code: 'INVALID_TYPE' })
  assert.throws(() => fixtures({ review: null }), { code: 'INVALID_TYPE' })
  const backend = fixtures('review')
  const query = { action: 'vote.select', input: { pollId: 'club', candidateId: 'green' } }
  assert.throws(() => backend.handle(query, { drop: 'false' }), { code: 'INVALID_TYPE' })
  for (const val of ['1', true, null, [], {}]) {
    assert.throws(
      () =>
        backend.handle({
          action: 'vote.submit',
          input: { pollId: 'club', candidateId: 'blue', requestId: 'r-1', resourceVersion: val },
        }),
      (e) => e.code === 'INVALID_TYPE' && e.diagnostic.path === '$.input.resourceVersion',
    )
  }
  assert.throws(() => backend.handle({ ...query, role: 'review' }), { code: 'UNKNOWN_FIELD' })
  assert.throws(() => backend.advance('20'), { code: 'INVALID_TYPE' })
  assert.equal(backend.handle(query).data.requestId, 'r-demo-club-1')
  const stats = backend.stats()
  for (const target of ['native', 'wasm']) {
    assert.deepEqual(validate('stats', JSON.stringify(stats), target), stats)
    assert.throws(() => validate('stats', JSON.stringify({ ...stats, votesWritten: false }), target), {
      code: 'INVALID_TYPE',
    })
    assert.throws(() => validate('stats', JSON.stringify({ ...stats, votesWritten: undefined }), target), {
      code: 'MISSING_FIELD',
    })
  }
  const gap = []
  gap.length = 1
  gap[4294967295] = 1
  assert.throws(() => assertWire(gap), { code: 'INVALID_INPUT' })
})

test('feature examples must pin workflow output and outbound payloads even when external oracles exist', () => {
  const docs = names()
    .filter((k) => k.startsWith('supply/') || k.startsWith('acceptance/supply/'))
    .map((k) => [k, load(k)])
  requireCases('supply', docs)
  for (const [file, s] of docs) {
    if (!file.startsWith('supply/')) continue
    delete s.expect.supply
    delete s.expect.requests
    for (const step of s.steps) if (step.expect) delete step.expect.supply
  }
  assert.throws(
    () => requireCases('supply', docs),
    (e) => {
      assert.equal(e.diagnostic.code, 'MISSING_EXAMPLE')
      assert.deepEqual(e.diagnostic.expected, ['output value supply', 'request arguments for supply.compare'])
      return true
    },
  )
})

test('a later manual lookup cannot count as recovery of the original lost write', async () => {
  const input = load('vote/lost')
  const {
    trace: { frames },
  } = await verify(pool, input, ['native'])
  assert.equal(recoveryDifference(input.steps, frames), null)
  const ack = frames.find((f) => f.event.type === 'settle' && f.event.response.code === 'TRANSPORT')
  const next = ack.effect
  delete ack.effect
  assert.ok(frames.some((f) => f.effect?.action === 'vote.status'))
  assert.deepEqual(recoveryDifference(input.steps, frames), {
    code: 'UNEXERCISED_RECOVERY',
    path: '$.steps[1].faults.drop',
    expected: 'vote.status',
    actual: 'no automatic lookup',
  })
  ack.effect = next
  ack.event.response = { kind: 'failure', code: 'FORBIDDEN' }
  assert.equal(recoveryDifference(input.steps, frames).actual, 'different response')
  for (const target of ['native', 'wasm']) {
    for (const [index, settings, code] of [
      [0, { drop: true }, 'UNUSED_SETTING'],
      [1, { drop: true, offline: true }, 'CONFLICTING_SETTINGS'],
      [1, { drop: true, malformed: true }, 'CONFLICTING_SETTINGS'],
    ]) {
      const bad = structuredClone(input)
      bad.steps[index].faults = settings
      assert.throws(
        () => validate('scenario', JSON.stringify(bad), target),
        (e) => e.code === code && e.diagnostic.path === '$.steps[' + index + '].faults.drop',
      )
    }
  }
})

test('Rust rejects ignored and contradictory experiment settings before opening a workflow', async () => {
  let starts = 0
  const spy = {
    create() {
      starts++
      throw Error('unexpected engine')
    },
  }
  for (const [name, index, patch, path, code] of [
    ['lost-reply', 0, { compete: true }, 'compete', 'UNUSED_SETTING'],
    ['lost-reply', 1, { compete: true }, 'compete', 'UNUSED_SETTING'],
    ['lost-reply', 0, { offline: true, malformed: true }, 'malformed', 'CONFLICTING_SETTINGS'],
    ['vote/member', 0, { elapseMs: 20 }, 'elapseMs', 'UNUSED_SETTING'],
    ['vote/member', 1, { drop: true, revoke: true }, 'drop', 'CONFLICTING_SETTINGS'],
    ['supply/prices', 1, { offline: true }, 'offline', 'UNUSED_SETTING'],
    ['edition/quote', 0, { malformed: true }, 'malformed', 'UNUSED_SETTING'],
  ]) {
    const s = load(name)
    s.steps[index].faults = patch
    for (const target of ['native', 'wasm']) {
      assert.throws(
        () => validate('scenario', JSON.stringify(s), target),
        (e) => e.code === code && e.diagnostic.path === '$.steps[' + index + '].faults.' + path,
      )
      await assert.rejects(verify(spy, s, [target]), { code: 'INVALID_SCENARIO' })
    }
  }
  for (const [name, key, value] of [
    ['lost-reply', 'member', false],
    ['vote/lost', 'seats', 1],
    ['supply/prices', 'now', 54],
  ]) {
    const s = load(name)
    s.initial = { [key]: value }
    for (const target of ['native', 'wasm']) {
      assert.throws(
        () => validate('scenario', JSON.stringify(s), target),
        (e) => e.code === 'UNUSED_SETTING' && e.diagnostic.path === '$.initial.' + key,
      )
      await assert.rejects(verify(spy, s, [target]), { code: 'INVALID_SCENARIO' })
    }
  }
  assert.equal(starts, 0)
})

test('a valid but incorrect intermediate oracle fails even if all six paths agree', async () => {
  const input = load('vote/member')
  input.steps[1].expect.ballot.remaining = 1
  const { report } = await verify(pool, input, ['native', 'wasm'])
  assert.equal(report.ok, false)
  assert.equal(report.runs, 6)
  assert.deepEqual(report.mismatches, [])
  assert.deepEqual(report.diff, { path: '$.steps[1].expect.ballot.remaining', expected: 1, actual: 2 })
})

test('bad intermediate output, problem code or second workflow cannot start an engine', async () => {
  const cases = [
    [(s) => (s.steps[4].expect.ballot.used = '2'), '$.steps[4].expect.ballot.used', 'INVALID_TYPE'],
    [(s) => s.steps[4].expect.actions.push('invalid'), '$.steps[4].expect.actions[2]', 'INVALID_ENUM'],
    [(s) => (s.steps[4].expect.code = 'UNKNOWN'), '$.steps[4].expect.code', 'INVALID_ENUM'],
    [(s) => (s.expect.code = 'FAKE'), '$.expect.code', 'INVALID_ENUM'],
    [
      (s) => s.steps.push({ action: 'edition.quote', input: { copies: 1, inks: 1 } }),
      '$.steps[8].action',
      'WRONG_MODULE',
    ],
  ]
  let engines = 0
  const spy = {
    create() {
      engines++
      throw new Error('started')
    },
  }
  for (const [change, path, code] of cases) {
    const s = load('vote/member')
    change(s)
    for (const target of ['native', 'wasm']) {
      assert.throws(
        () => validate('scenario', JSON.stringify(s), target),
        (e) => e.code === code && e.diagnostic.path === path,
      )
      await assert.rejects(verify(spy, s, [target]), { code: 'INVALID_SCENARIO' })
    }
  }
  assert.equal(engines, 0)
})

for (const target of ['native', 'wasm']) {
  test(target + ' read-only observations cannot change the next effect, event or stamp', async () => {
    const input = { pollId: 'open', candidateId: 'green' }
    const observed = []
    const { session } = await openLab(pool, {
      scope: 'review',
      target,
      observe: (e, f) => {
        if (e.type === 'dispatch') observed.push(e.input.candidateId)
        f.view.phase = 'corrupted'
        f.view.stamp.revision = 50000
        if (f.effect) f.effect.input.candidateId = 'sand'
      },
    })
    try {
      const pending = session.dispatch('vote.select', input)
      input.candidateId = 'blue'
      const selected = await pending
      assert.equal(selected.phase, 'voteSelected')
      assert.equal(selected.ballot.candidateId, 'green')
      assert.deepEqual(observed, ['green'])
      assert.equal((await session.dispatch('vote.submit')).ballot.used, 1)
    } finally {
      await session.close()
    }
  })
  test(target + ' CLI uses the real HTTP adapter and the server makes the final decision', async (t) => {
    const server = await start(0)
    t.after(() => server.close())
    const args = [
      'run',
      'reservation.prepare',
      JSON.stringify({ workshopId: 'ws-7', quantity: 1 }),
      '--target',
      target,
      '--server',
      server.url,
    ]
    const { stdout } = await promisify(execFile)(cli, args)
    const view = JSON.parse(stdout)
    assert.equal(view.phase, 'awaitingConfirmation')
    assert.deepEqual(view.actions, ['reservation.status'])
    assert.ok(!view.operation)
    assert.ok(manifest.wireId.length)
  })
}
