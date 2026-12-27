import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { capture, sandbox } from '../node/lab.mjs'
import { active, root, manifest } from '../node/cores.mjs'
import { validate } from '../node/guard.mjs'
import { load, verify } from '../node/scenarios.mjs'
import { start } from '../server/main.mjs'

const source = load('lost-reply')
const raw = (x) => JSON.stringify(x)
const diagnostics = (mode, bytes, target) => {
  try {
    validate(mode, bytes, target)
  } catch (error) {
    if (error.diagnostic) return error.diagnostic
    throw error
  }
  throw new Error('Accepted invalid document in ' + mode)
}
function rejected(mode, object, path, code = 'INVALID_TYPE') {
  const bytes = typeof object === 'string' || Buffer.isBuffer(object) ? object : raw(object)
  const wasm = diagnostics(mode, bytes, 'wasm')
  const native = diagnostics(mode, bytes, 'native')
  assert.deepEqual(wasm, native)
  assert.equal(native.path, path)
  assert.equal(native.code, code)
  assert.ok(native.actual && native.expected)
  assert.doesNotMatch(raw(native), /sensitive-value/)
}

test('all simulated conditions and optional fields have one Rust interpretation', () => {
  for (const name of ['compete', 'revoke', 'offline', 'malformed', 'drop']) {
    for (const x of [0, 1, 'false', 'true', null, [], {}]) {
      const s = structuredClone(source)
      s.steps[2].faults[name] = x
      rejected('scenario', s, '$.steps[2].faults.' + name)
    }
    for (const x of [false, true]) {
      const data = { [name]: x }
      for (const target of ['wasm', 'native']) assert.deepEqual(validate('faults', raw(data), target), data)
    }
    assert.throws(() => sandbox('review').configure({ [name]: 'false' }), { code: 'INVALID_TYPE' })
  }
  for (const [mode, object, path, code] of [
    ['initial', { seats: 1000001 }, '$.seats', 'OUT_OF_RANGE'],
    ['initial', { seats: -1 }, '$.seats', 'OUT_OF_RANGE'],
    ['initial', { now: 0 }, '$.now', 'OUT_OF_RANGE'],
    ['initial', { now: '123' }, '$.now'],
    ['initial', { seats: null }, '$.seats'],
    ['faults', { elapseMs: -1 }, '$.elapseMs', 'OUT_OF_RANGE'],
    ['faults', { elapseMs: 86400001 }, '$.elapseMs', 'OUT_OF_RANGE'],
    ['faults', { elapseMs: 1.5 }, '$.elapseMs'],
    ['faults', { elapseMs: false }, '$.elapseMs'],
    ['faults', { elapseMs: 'sensitive-value' }, '$.elapseMs'],
    ['faults', { typo: 'sensitive-value' }, '$.typo', 'UNKNOWN_FIELD'],
    ['scenario', { ...source, initial: null }, '$.initial'],
    ['scenario', { ...source, scope: 'root' }, '$.scope', 'INVALID_ENUM'],
    ['scenario', { ...source, profile: { ...active, writes: 1 } }, '$.profile.writes'],
    ['scenario', { ...source, profile: { ...active, schema: 12 } }, '$.profile', 'INCOMPATIBLE'],
    ['scenario', { ...source, profile: { ...active, state: undefined } }, '$.profile.state', 'MISSING_FIELD'],
    ['scenario', { ...source, steps: [] }, '$.steps', 'OUT_OF_RANGE'],
    [
      'scenario',
      { ...source, steps: [{ action: 'edition.quote', input: { copies: 1, inks: 10 } }] },
      '$.steps[0].input.inks',
      'OUT_OF_RANGE',
    ],
    [
      'scenario',
      { ...source, steps: [{ action: 'edition.quote', input: { copies: '1', inks: 1 } }] },
      '$.steps[0].input.copies',
    ],
    [
      'scenario',
      { ...source, steps: [{ action: 'reservation.prepare', input: { workshopId: 'ws-7' } }] },
      '$.steps[0].input.quantity',
      'MISSING_FIELD',
    ],
    [
      'scenario',
      { ...source, steps: [{ action: 'reservation.confirm', input: { approved: true } }] },
      '$.steps[0].input.approved',
      'UNKNOWN_FIELD',
    ],
    ['scenario', { ...source, steps: [{ action: 'reservation.confirm', input: null }] }, '$.steps[0].input'],
    [
      'scenario',
      { ...source, steps: [{ action: 'reservation.confirm', faults: null }] },
      '$.steps[0].faults',
    ],
    ['scenario', { ...source, steps: [{ action: 'not.here' }] }, '$.steps[0].action', 'UNKNOWN_ACTION'],
    ['scenario', { ...source, scope: 'propose' }, '$.steps[2].action', 'NOT_ALLOWED'],
    ['scenario', { ...source, scope: 'public' }, '$.steps[1].action', 'NOT_ALLOWED'],
    [
      'scenario',
      { ...source, expect: { ...source.expect, bookedByOwner: 'false' } },
      '$.expect.bookedByOwner',
    ],
    ['scenario', { ...source, expect: { ...source.expect, deductions: true } }, '$.expect.deductions'],
    [
      'scenario',
      { ...source, expect: { ...source.expect, phases: ['fake'] } },
      '$.expect.phases[0]',
      'INVALID_ENUM',
    ],
    ['scenario', { ...source, expect: { ...source.expect, effects: [{}] } }, '$.expect.effects[0]'],
    ['scenario', { ...source, expect: { ...source.expect, actions: null } }, '$.expect.actions'],
    ['json', Buffer.from([0x22, 0xff, 0x22]), '$', 'INVALID_JSON'],
    ['json', '{"k":0,"\\u006b":true}', '$.k', 'DUPLICATE_KEY'],
    ['json', Buffer.alloc(524289), '$', 'LIMIT'],
  ])
    rejected(mode, object, path, code)
  for (const target of ['native', 'wasm']) {
    for (const settings of [{ elapseMs: 0 }, { elapseMs: 86400000 }, {}])
      assert.deepEqual(validate('faults', raw(settings), target), settings)
    for (const settings of [{ now: 1, seats: 0 }, { seats: 1000000 }, {}])
      assert.deepEqual(validate('initial', raw(settings), target), settings)
  }
})

test('invalid last step or expectation cannot even allocate an engine', async () => {
  let starts = 0
  const spy = {
    create() {
      starts++
      throw new Error('started')
    },
  }
  for (const change of [(s) => (s.steps[2].faults.drop = 'false'), (s) => (s.expect.effects[2] = null)]) {
    const s = structuredClone(source)
    change(s)
    await assert.rejects(capture(spy, s), { code: 'INVALID_TYPE' })
    await assert.rejects(verify(spy, s, ['native', 'wasm']), { code: 'INVALID_SCENARIO' })
  }
  assert.equal(starts, 0)
})

test('HTTP ingress validates raw bytes before routing, publishing or changing the fixture', async (t) => {
  const app = await start(0)
  t.after(() => app.close())
  const post = async (path, body) => {
    const res = await fetch(app.url + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : raw(body),
    })
    return { status: res.status, text: await res.text() }
  }
  const hello = { scope: 'review', profile: active }
  const args = { ...hello, wireId: manifest.wireId }
  const deny = async (path, body, badPath) => {
    const result = await post(path, body)
    assert.equal(result.status, 400, result.text)
    assert.equal(JSON.parse(result.text).diagnostic.path, badPath)
    assert.doesNotMatch(result.text, /sensitive-value/)
  }
  await deny('/lab/open', hello, '$.wireId')
  const mismatch = await post('/lab/open', { ...args, wireId: 'older' })
  assert.equal(mismatch.status, 409)
  assert.equal(JSON.parse(mismatch.text).diagnostic.path, '$.wireId')
  await deny('/lab/open', { ...args, mode: false }, '$.mode')
  await deny('/lab/open', { ...args, profile: { ...active, writes: 'false' } }, '$.profile.writes')
  await deny('/lab/open', raw(args).replace('"api":1', '"api":1,"api":2'), '$.profile.api')
  await deny(
    '/lab/compare',
    {
      format: 'relay.trace/1',
      frames: [
        { event: { type: 'open', ...hello, profile: { ...active, writes: 1 } }, view: { phase: 'blank' } },
      ],
    },
    '$.frames[0].event.profile.writes',
  )
  const open = async (mode) => JSON.parse((await post('/lab/open', { ...args, mode })).text).token
  const token = await open('wasm')
  const remote = await open('native')
  const request = {
    action: 'reservation.prepare',
    input: { workshopId: 'ws-7', operationId: 'op-demo', resourceVersion: 41, quantity: 1 },
  }
  const event = { type: 'open', ...args, generation: 'one' }
  for (const settings of [{ drop: 'sensitive-value' }, { drop: null }, { compete: 1 }, { compete: [] }]) {
    const path = '$.settings.' + Object.keys(settings)[0]
    await deny('/api/booking', { token, request, settings }, path)
    await deny('/engine/send', { token: remote, event, settings }, path)
  }
  await deny(
    '/api/booking',
    raw({ token, request }).replace('"quantity":1', '"quantity":1.000000000000000001'),
    '$.request.input.quantity',
  )
  await deny(
    '/api/booking',
    { token, request: { ...request, input: { ...request.input, resourceVersion: '41' } } },
    '$.request.input.resourceVersion',
  )
  const info = JSON.parse(
    (
      await post('/api/booking', {
        token,
        request: { action: 'workshop.read', input: { workshopId: 'ws-7' } },
      })
    ).text,
  )
  assert.equal(info.data.operation, undefined)
  assert.equal(info.data.workshop.remainingSeats, 1)
  const frames = (await post('/engine/send', { token: remote, event })).text
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s))
  assert.equal(frames[0].view.stamp.revision, 1)
  assert.equal(frames[1].done, true)
  const stamp = frames[0].view.stamp
  const dispatch = { type: 'dispatch', stamp, action: 'edition.quote', input: { copies: '2', inks: 1 } }
  await deny('/engine/send', { token: remote, event: dispatch }, '$.event.input.copies')
  for (const id of [token, remote]) assert.equal((await post('/lab/close', { token: id })).status, 200)
})

test('one-off CLI validates commands before touching an HTTP session', () => {
  for (const value of ['null', '"false"', '1.000000000000000001']) {
    const r = spawnSync(
      root + 'kkwari',
      ['run', 'edition.quote', '{"copies":' + value + ',"inks":1}', '--server', 'http://127.0.0.1:1'],
      { encoding: 'utf8' },
    )
    assert.equal(r.status, 1)
    assert.ok(r.stdout.includes('$.input.copies'), r.stdout + r.stderr)
  }
})
