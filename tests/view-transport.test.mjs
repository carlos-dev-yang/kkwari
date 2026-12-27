import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { viewBridge } from '../server/views.mjs'
import { startCatalogue } from '../server/catalogue.mjs'
import { createHost, serviceEffects } from '../runtime/host.mjs'
import { openController } from '../runtime/bind.mjs'
import { active, engines, manifest } from '../node/cores.mjs'
import { validate } from '../node/guard.mjs'

async function serverFor(t, options = {}) {
  const pool = engines(),
    api = await startCatalogue({ scope: 'review' })
  const identities = new Map()
  const handles = []
  let opens = 0
  for (const [name, grants] of [
    ['alice', ['owner']],
    ['bob', ['owner']],
    ['audit', []],
  ]) {
    const life = new AbortController()
    const context = {
      signal: life.signal,
      revoke: () => life.abort(),
      async open() {
        opens++
        const { url, key } = api.connection
        const host = createHost({
          core: pool.create('native'),
          perform: serviceEffects(url, { authorization: 'Bearer ' + key }),
        })
        const binding = await openController(host, manifest, {
          module: 'press',
          scope: 'review',
          profile: active,
          grants,
          signal: life.signal,
        })
        handles.push(binding)
        return binding
      },
    }
    identities.set(name, context)
  }
  // Test credentials select different authenticated subjects. They are not
  // sent to the engine or inferred from the UI, origin, command or user agent.
  const bridge = viewBridge((req) => identities.get(req.headers.authorization), options)
  const server = createServer((req, res) => bridge.handle(req, res, origin))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  t.after(async () => {
    await bridge.close()
    await Promise.all(handles.map((h) => h.close()))
    server.closeAllConnections()
    await new Promise((r) => server.close(r))
    await api.close()
    pool.close()
  })
  const post = (path, body, headers = {}) =>
    fetch(origin + '/view/' + path, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', authorization: 'alice', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    })
  const open = async (authorization) => {
    const res = await post('open', {}, { authorization })
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('cache-control'), 'private, no-store')
    assert.equal(res.headers.get('x-robots-tag'), 'noindex')
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
    let buffer = ''
    async function receive() {
      while (!buffer.includes('\n')) {
        const part = await reader.read()
        if (part.done) return null
        buffer += part.value
      }
      const i = buffer.indexOf('\n')
      const bytes = buffer.slice(0, i)
      buffer = buffer.slice(i + 1)
      return JSON.parse(bytes)
    }
    const { id, view } = await receive()
    return {
      view,
      receive,
      id,
      send: (body, headers) => post('send', body, { authorization, 'x-relay-view': id, ...headers }),
    }
  }
  return { post, open, api, identities, opens: () => opens }
}

test('untrusted open messages cannot select a person, purpose, permission, or start an effect', async (t) => {
  const { post, api, opens } = await serverFor(t)
  for (const headers of [
    { origin: 'null' },
    { origin: 'https://other.example' },
    { authorization: 'unknown' },
  ]) {
    assert.equal((await post('open', {}, headers)).status, 403)
  }
  for (const bad of [
    '{"scope":"review"}',
    '{"grants":["owner"]}',
    '{"principal":"alice"}',
    '{"x":0,"x":0}',
    '[]',
    'true',
    'null',
  ]) {
    const res = await post('open', bad)
    assert.equal(res.status, 400)
    assert.match((await res.json()).path, /^\$/)
  }
  assert.equal(opens(), 0)
  assert.equal(api.calls.length, 0)
})

test('same privileges still isolate actor, view, revision and effect, with a terminal frame on revocation', async (t) => {
  const { open, api, identities } = await serverFor(t)
  const a = await open('alice'),
    b = await open('bob'),
    spectator = await open('audit')
  const command = { revision: a.view.revision, action: 'press.estimate', input: { copies: 101, inks: 2 } }
  assert.notEqual(a.view.revision, b.view.revision)
  assert.equal((await a.send(command, { authorization: 'bob' })).status, 403)
  assert.equal((await a.send(command, { authorization: 'unknown' })).status, 403)
  assert.equal((await a.send(command, { 'x-relay-view': spectator.id })).status, 403)
  assert.equal((await b.send(command)).status, 409)
  assert.equal((await a.send({ ...command, action: 'rates.read' })).status, 403)
  for (const bad of [
    { ...command, grant: 'owner' },
    { ...command, form: 'false' },
    { ...command, form: 1 },
    { ...command, input: { ...command.input, price: 1 } },
    { ...command, input: { copies: '101', inks: 2 } },
    JSON.stringify(command).replace(/(?<=copies":)101(?=,)/, '101.0000000000000000001'),
    JSON.stringify(command).replace('"inks":2', '"inks":1,"in\\u006bs":2'),
  ]) {
    const r = await a.send(bad)
    assert.equal(r.status, 400, JSON.stringify(bad))
    assert.match((await r.json()).path, /^\$/)
  }
  assert.equal(api.calls.length, 0)
  const ok = await a.send(command)
  assert.equal(ok.status, 200)
  const pending = (await a.receive()).view
  assert.deepEqual([pending.busy, pending.rows, pending.actions], [true, [], []])
  const shown = (await a.receive()).view
  assert.equal(shown.revision, (await ok.json()).revision)
  assert.deepEqual(
    shown.actions.map((a) => a.action),
    ['press.estimate', 'press.save'],
  )
  assert.doesNotMatch(
    JSON.stringify(shown),
    /vendorId|scope|owner|sourcing|reference|ticket|inventory|offers|Bearer|grant/,
  )
  const save = { revision: shown.revision, action: 'press.save', input: {} }
  assert.equal((await a.send(command)).status, 409)
  assert.equal((await b.send(save)).status, 409)
  assert.equal((await a.send(save, { authorization: 'audit' })).status, 403)
  const viewer = await spectator.send(
    { ...command, revision: spectator.view.revision },
    { 'user-agent': 'Googlebot' },
  )
  assert.equal(viewer.status, 200)
  const v = await viewer.json()
  assert.equal((await spectator.send({ ...save, revision: v.revision })).status, 403)
  identities.get('alice').revoke()
  assert.deepEqual(await a.receive(), { error: 'FORBIDDEN' })
  assert.equal(await a.receive(), null)
  assert.equal((await a.send(save)).status, 403)
  assert.deepEqual(
    api.calls.map((e) => e.action),
    ['press.estimate', 'press.estimate'],
  )
})

test('bridge capacity and expiry reclaim an idle connection', async (t) => {
  const { open, post, opens } = await serverFor(t, { limit: 1, ttl: 450 })
  const a = await open('alice')
  assert.equal((await post('open', {})).status, 429)
  assert.equal(opens(), 1)
  assert.deepEqual(await a.receive(), { error: 'EXPIRED' })
  assert.equal(await a.receive(), null)
  const b = await open('bob')
  assert.notEqual(a.id, b.id)
  assert.equal(opens(), 2)
})

test('Rust rejects malformed view expectations, before replay and in both verifier targets', () => {
  const example = {
    case: 'read',
    step: 1,
    scope: 'public',
    grants: [],
    fields: ['copies'],
    actions: ['press.estimate'],
  }
  for (const target of ['native', 'wasm']) {
    for (const [key, value] of [
      ['grants', 'owner'],
      ['readOnly', 'false'],
      ['readOnly', 1],
      ['readOnly', null],
      ['step', 0],
      ['step', true],
      ['fields', {}],
      ['actions', false],
      ['role', 'owner'],
    ]) {
      assert.throws(
        () => validate('view.cases/press', JSON.stringify([{ ...example, [key]: value }]), target),
        (err) => err.diagnostic.path === '$[0].' + key,
      )
    }
    const probe = (row) =>
      validate('view.cases/press', JSON.stringify([example, { ...example, ...row }]), target)
    for (const [row, code, at] of [
      [{ scope: 'review', grants: ['ownre'] }, 'INVALID_GRANT', 'grants[0]'],
      [{ scope: 'review', grants: ['pricing'] }, 'INVALID_GRANT', 'grants[0]'],
      [{ grants: ['owner'] }, 'NOT_ALLOWED', 'grants[0]'],
      [{ scope: 'review', grants: ['owner', 'owner'] }, 'DUPLICATE_ITEM', 'grants[1]'],
      [{ fields: ['copies', 'copies'] }, 'DUPLICATE_ITEM', 'fields[1]'],
      [{ actions: ['press.save', 'press.save'] }, 'DUPLICATE_ITEM', 'actions[1]'],
    ])
      assert.throws(
        () => probe(row),
        (e) => e.code === code && e.diagnostic.path === '$[1].' + at,
      )
    assert.equal(probe({ scope: 'review', grants: ['owner'] }).length, 2)
  }
})

test('authorization is checked again after asynchronous Rust input validation', async (t) => {
  const started = Promise.withResolvers(),
    proceed = Promise.withResolvers()
  const { open, identities, api } = await serverFor(t, {
    async decode(mode, bytes) {
      const value = validate(mode, bytes)
      if (mode === 'view.send') {
        started.resolve()
        await proceed.promise
      }
      return value
    },
  })
  const c = await open('alice')
  const request = c.send({
    revision: c.view.revision,
    action: 'press.estimate',
    input: { copies: 201, inks: 2 },
  })
  await started.promise
  identities.set('alice', identities.get('bob'))
  proceed.resolve()
  assert.equal((await request).status, 403)
  assert.equal(api.calls.length, 0)
})
