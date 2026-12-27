import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { active, engines, manifest, root, common } from '../node/cores.mjs'
import { capture, compare, difference } from '../node/lab.mjs'
import { load, verify } from '../node/scenarios.mjs'
import { requireCases } from '../node/checker.mjs'
import { checked } from '../node/guard.mjs'
import { toolsFor } from '../runtime/tools.mjs'

const pool = engines()
after(() => pool.close())
const original = JSON.parse(readFileSync(root + 'tests/fixtures/original.json'))
const sorted = (_, v) =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : v
const digest = (obj) => createHash('sha256').update(JSON.stringify(obj, sorted)).digest('hex')
const entries = ['workshop.read', 'reservation.prepare', 'reservation.status', 'edition.quote']

test('a deleted or weakened reviewed case fails before execution', () => {
  const reviewed = JSON.parse(readFileSync(root + 'tests/fixtures/reviewed.json'))
  for (const id of ['booking', 'vote', 'edition', 'supply', 'press']) {
    const cases = Object.keys(reviewed[id]).map((name) => 'acceptance/' + id + '/' + name)
    assert.ok(cases.length >= 2)
    const docs = cases.map((k) => [k, load(k)])
    const checks = [docs.slice(1), structuredClone(docs)]
    delete checks[1][0][1].expect.effects
    for (const [i, changed] of checks.entries()) {
      assert.throws(
        () => requireCases(id, changed),
        (e) =>
          e.diagnostic.code === 'ORACLE_CHANGED' &&
          e.diagnostic.actual === (i ? 'changed' : 'missing') &&
          e.diagnostic.path === 'tests/' + cases[0] + '.json',
      )
    }
  }
})

test('original inputs, independent expectations and every pre-refactor frame remain fixed', async () => {
  assert.equal(Object.keys(original).length, 15)
  for (const [name, baseline] of Object.entries(original)) {
    const scenario = load(name)
    assert.equal(digest(scenario), baseline.scenario, name)
    for (const target of ['native', 'wasm']) {
      const {
        trace: { frames },
      } = await capture(pool, scenario, target)
      // A new module can only extend the menu on an unbound subscription.
      // The separate scope test checks the entire current menu exactly.
      frames[0].view.actions = frames[0].view.actions.filter((a) => entries.includes(a))
      assert.equal(frames.length, baseline.frames.length, name)
      for (const [i, frame] of frames.entries())
        assert.equal(digest(frame), baseline.frames[i], name + ' ' + target + ' $.frames[' + i + ']')
    }
  }
})

test('booking keeps the v1 commands and outputs while checking nested facts in Rust', () => {
  const before = JSON.parse(readFileSync(root + 'tests/fixtures/booking-v1-contract.json'))
  const current = JSON.parse(readFileSync(root + 'engine/features/booking/contract.json'))
  assert.equal(current.version, 4)
  assert.deepEqual(current.view.grants, ['seats', 'owner'])
  assert.deepEqual(
    current.commands.map((c) => c.grant),
    [undefined, 'owner', 'owner', 'owner', 'owner'],
  )
  current.public = current.output
  delete current.output
  delete current.view
  for (const c of current.commands) delete c.grant
  delete current.types.Fact
  for (const c of current.commands) delete c.reply
  assert.deepEqual(
    { ...current, version: 1 },
    {
      ...before,
      fixture: { ...before.fixture, clock: true, compete: ['Confirm'] },
    },
  )
  const commands = manifest.commands.filter((c) => c.module === 'booking')
  assert.equal(commands.length, 5)
  for (const { replySchema: schema } of commands) {
    assert.deepEqual(schema.required, ['checkedAt', 'workshop'])
    assert.ok(schema.properties.operation.properties.proposalId)
    assert.equal(schema.properties.workshop.properties.remainingSeats.type, 'integer')
    assert.equal(schema.properties.operation.additionalProperties, false)
    assert.equal(schema.additionalProperties, false)
    assert.ok(!schema.properties.operation.required.includes('proposalId'))
  }
  assert.doesNotMatch(JSON.stringify(toolsFor(manifest, 'propose', active)), /replySchema|draftId|checkedAt/)
})

test('vote v2 behavior and externally specified examples survive typed reply migration', async () => {
  const frozen = JSON.parse(readFileSync(root + 'tests/fixtures/vote-v2.json'))
  assert.equal(Object.keys(frozen).length, 14)
  for (const [name, base] of Object.entries(frozen)) {
    const s = load(name)
    assert.equal(digest(s), base.scenario, name)
    for (const target of ['native', 'wasm']) {
      const {
        trace: { frames },
      } = await capture(pool, s, target)
      frames[0].view.actions = frames[0].view.actions.filter((a) => a.startsWith('vote.'))
      assert.equal(frames.length, base.frames.length)
      for (const [i, frame] of frames.entries())
        assert.equal(digest(frame), base.frames[i], name + ' ' + target + ' $.frames[' + i + ']')
    }
  }
})

test('vote server records are validated by Rust and excluded from model and public projections', () => {
  assert.equal(manifest.modules.vote.version, 5)
  const before = JSON.parse(readFileSync(root + 'tests/fixtures/vote-v2-contract.json'))
  const now = JSON.parse(readFileSync(root + 'engine/features/vote/contract.json'))
  assert.deepEqual(now.view.grants, ['owner'])
  assert.ok(now.commands.every((c) => c.grant === 'owner'))
  now.public = now.output
  delete now.output
  delete now.view
  for (const c of now.commands) delete c.grant
  delete now.types.Receipt
  for (const command of now.commands) delete command.reply
  assert.deepEqual(
    { ...now, version: 2 },
    {
      ...before,
      fixture: { ...before.fixture, compete: ['Submit'] },
    },
  )
  const commands = manifest.commands.filter((c) => c.module === 'vote')
  assert.equal(commands.length, 3)
  for (const c of commands) {
    assert.ok(c.replySchema.required.includes('requestId'))
    assert.equal(c.replySchema.properties.applied.type, 'boolean')
    assert.equal(c.replySchema.additionalProperties, false)
  }
  assert.doesNotMatch(
    JSON.stringify(toolsFor(manifest, 'propose', active)),
    /requestId|resourceVersion.*applied|replySchema/,
  )
  assert.doesNotMatch(JSON.stringify(manifest.outputSchema), /requestId|applied/)
})

test('public output follows the Rust allowlist including nested fields and restricted roles', async () => {
  const { trace } = await capture(pool, load('lost-reply'))
  const candidate = trace.frames.find((f) => f.view.phase === 'awaitingConfirmation').view
  assert.ok(candidate.operation.proposalId)
  const view = common({
    ...candidate,
    phone: 'private',
    workshop: { ...candidate.workshop, email: 'private' },
  })
  assert.doesNotMatch(JSON.stringify(view), /private|operation|proposalId|stamp|checkedAt/)
  assert.deepEqual(checked('output', view), view)
  assert.throws(() => checked('output', { ...view, operation: candidate.operation }), {
    code: 'UNKNOWN_FIELD',
  })
  assert.throws(() => checked('output', { ...view, workshop: { ...view.workshop, remainingSeats: '1' } }), {
    code: 'INVALID_TYPE',
  })
  assert.throws(() => common({ ...candidate, workshop: { ...candidate.workshop, title: undefined } }), {
    code: 'INVALID_OUTPUT',
  })
  const tools = toolsFor(manifest, 'propose', active)
  assert.doesNotMatch(
    JSON.stringify(tools),
    /proposalId|operationId|reservation[._]confirm|reservation[._]decline|checkedAt/,
  )
  assert.deepEqual(
    tools.find((t) => t.name === 'edition_quote').outputSchema.properties.quote,
    manifest.modules.edition.output.properties.quote,
  )
})

test('an independent request oracle catches the wrong order, arguments, delays and forbidden behavior', async () => {
  const scenario = load('lost-reply')
  const input = { workshopId: 'ws-7' }
  const operation = { ...input, operationId: 'op-demo' }
  scenario.expect.requests = [
    { action: 'workshop.read', input, afterMs: 0 },
    { action: 'reservation.prepare', input: { ...operation, quantity: 1, resourceVersion: 41 }, afterMs: 0 },
    {
      action: 'reservation.confirm',
      input: { ...operation, proposalId: 'p-demo', resourceVersion: 41 },
      afterMs: 0,
    },
    { action: 'reservation.status', input: operation, afterMs: 250 },
  ]
  scenario.expect.forbid = ['reservation.decline']
  assert.equal((await verify(pool, scenario, ['native', 'wasm'])).report.ok, true)
  for (const [path, mutate] of [
    ['requests[2].input.resourceVersion', (e) => e.requests[2].input.resourceVersion++],
    ['requests[3].afterMs', (e) => (e.requests[3].afterMs = 0)],
    ['requests[1].action', (e) => e.requests.splice(1, 2, e.requests[2], e.requests[1])],
    ['forbid', (e) => e.forbid.push('reservation.confirm')],
  ]) {
    const bad = structuredClone(scenario)
    mutate(bad.expect)
    const { report } = await verify(pool, bad, ['native', 'wasm'])
    assert.equal(report.ok, false)
    assert.equal(report.diff.path, '$.expect.' + path)
    assert.deepEqual(report.mismatches, []) // all six paths agree and still fail
  }
})

test('a negative example must fail with its declared code and preserve state', async () => {
  const scenario = {
    name: 'no-history',
    scope: 'propose',
    steps: [{ action: 'edition.undo', reject: 'NOT_ALLOWED' }],
    expect: { phases: ['blank', 'blank'], effects: [] },
  }
  const { report, trace } = await verify(pool, scenario, ['native', 'wasm'])
  assert.equal(report.ok, true, JSON.stringify(report))
  assert.deepEqual(trace.frames[0].view, trace.frames[1].view)
  assert.equal(trace.frames[1].rejected, 'NOT_ALLOWED')
  assert.deepEqual(checked('trace', trace), trace)
  scenario.steps[0].reject = 'INVALID_INPUT'
  const wrong = await verify(pool, scenario, ['native'])
  assert.equal(wrong.report.diff.path, '$.steps[0].reject')
  assert.equal(wrong.report.diff.actual, 'NOT_ALLOWED')
  scenario.steps[0] = { action: 'edition.quote', input: { copies: 1, inks: 1 }, reject: 'NOT_ALLOWED' }
  const allowed = await verify(pool, scenario, ['wasm'])
  assert.equal(allowed.report.diff.actual, 'accepted')
})
