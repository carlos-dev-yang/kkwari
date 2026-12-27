// Exercise the Worker session with the production controller and synchronizer.
// Supply independent peers at the transport and Wasm boundaries. The browser
// installation test covers the real Rust codec and the actual wire transports.
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { pathToFileURL } from 'node:url'

// Node resolves imported Worker modules to the physical directory. The OS may
// advertise the same temporary folder through an alias such as /var on macOS.
const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'kkwari host worker ')))
after(() => rmSync(dir, { recursive: true, force: true }))
for (const name of ['runtime/session', 'runtime/controller', 'runtime/host', 'runtime/operation',
  'runtime/app', 'runtime/stream', 'runtime/wasm', 'runtime/bind', 'runtime/client', 'runtime/publisher',
  'adapters/realtime', 'adapters/stream-codec', 'adapters/recovery'])
  cpSync(new URL('../../../' + name + '.mjs', import.meta.url), join(dir, name + '.mjs'))
for (const file of ['session.mjs', 'index.mjs', 'flows.mjs', 'options.mjs', 'page.mjs', 'worker.mjs'])
  cpSync(new URL('../sdk/' + file, import.meta.url), join(dir, file))
writeFileSync(join(dir, 'binding.mjs'), "export default { modules: ['desk'], external: false }\n")
writeFileSync(join(dir, 'streams.mjs'), 'export const openStreams = (config) => config.signal.connect(config)\n')
const load = (file) => import(pathToFileURL(join(dir, file + '.mjs')).href)
const { openSession } = await load('session')
const { channel, viewProtocol } = await load('runtime/controller')
const { KkwariError } = await load('runtime/host')
const failure = (code) => (e) => e instanceof KkwariError && e.code === code
const task = { scope: 'review', grants: ['member', 'editor'], open: 'desk.pull', refresh: 'desk.pull', follow: 'ws' }
const fact = (sequence) => ({ kind: 'fact', api: 1, data: { sequence } })

function globals(t, fields) {
  for (const [name, value] of Object.entries(fields)) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value })
    t.after(() => prior ? Object.defineProperty(globalThis, name, prior) : delete globalThis[name])
  }
}

test('local and hosted pages start their Worker with the full build ID', async (t) => {
  const { default: binding } = await load('binding')
  const wasmSha256 = 'a'.repeat(64), buildId = 'b'.repeat(64)
  let sent
  globals(t, {
    document: { defaultView: new EventTarget() },
    Worker: class {
      postMessage(message) {
        sent = message
        queueMicrotask(() => this.onmessage({ data: { code: 'INCOMPATIBLE' } }))
      }
      terminate() {}
    },
  })
  for (const host of [undefined, { version: 1 }]) {
    Object.defineProperty(globalThis, 'document', { value: { defaultView: new EventTarget() } })
    Object.assign(binding, { host, wasmSha256, buildId })
    const { startKkwari } = await import(pathToFileURL(join(dir, 'index.mjs')) + '?host=' + !!host)
    await assert.rejects(startKkwari(), failure('INCOMPATIBLE'))
    assert.deepEqual(sent, { options: { lang: 'en' }, buildId })
  }
})

test('a mixed build cannot fetch Wasm or start a session', async (t) => {
  const { default: binding } = await load('binding')
  const wasmSha256 = 'a'.repeat(64), buildId = 'b'.repeat(64)
  const fetched = []
  t.mock.method(globalThis, 'fetch', async (url) => {
    fetched.push(url)
    return new Response(null, { status: 503 })
  })
  const self = { close() {} }
  globals(t, { self })
  let serial = 0
  const attempts = [
    [buildId, { wasmSha256 }, 'INCOMPATIBLE'],
    [buildId, { buildId, wasmSha256 }, 'INCOMPATIBLE'],
    [buildId, { buildId: 'c'.repeat(64) }, 'INCOMPATIBLE'],
    [undefined, {}, 'INCOMPATIBLE'],
    ['not-a-hash', { buildId: 'not-a-hash' }, 'INCOMPATIBLE'],
    [buildId, { buildId }, 'WASM_UNAVAILABLE'],
  ]
  for (const host of [undefined, { version: 1 }]) {
    for (const [id, packet, expected] of attempts) {
      Object.assign(binding, { host, wasmSha256, buildId: id })
      const result = Promise.withResolvers()
      self.postMessage = result.resolve
      const { installWorker } = await import(pathToFileURL(join(dir, 'worker.mjs')) + '?test=' + serial++)
      installWorker(host ? { session: () => load('session') } : {})
      self.onmessage({ data: { ...packet, options: { lang: 'en' } } })
      assert.equal((await result.promise).code, expected)
      assert.deepEqual(fetched.splice(0).map(String), expected === 'WASM_UNAVAILABLE'
        ? [pathToFileURL(join(dir, 'engine.wasm')).href] : [])
    }
  }
})

async function documentApp(t, hosted = true, follow = false) {
  const { default: binding } = await load('binding')
  const routes = { desk: follow ? { follow: 'ws' } : {}, map: {} }
  Object.assign(binding, { host: hosted ? { version: 1, modules: routes } : undefined, modules: ['desk', 'map'] })
  let worker
  globals(t, {
    document: undefined,
    Worker: class {
      constructor() { worker = this }
      postMessage() {}
      terminate() { this.ended = true }
    },
  })
  const { startKkwari } = await import(pathToFileURL(join(dir, 'index.mjs')) + '?actor=' + hosted + follow)
  const emit = (data) => worker.onmessage?.({ data })
  const packet = (module, event) => ({ module, packet: JSON.stringify({
    protocol: 'kkwari.stream/1', id: module, ...event,
  }) })
  function open(...messages) {
    Object.defineProperty(globalThis, 'document', { value: { defaultView: new EventTarget() } })
    const opening = startKkwari()
    for (const data of messages) emit(data)
    for (const module of binding.modules) emit(packet(module, {
      seq: 1, kind: 'view', view: {
        protocol: viewProtocol, revision: '1', busy: false, lang: 'en', rows: [], columns: [],
        actions: [{ action: module + '.read', access: 'read' }],
      },
    }))
    return opening
  }
  return { open, emit, packet, ended: () => worker.ended, end: (code) => emit(packet('map', { seq: 2, kind: 'end', code })) }
}

test('the Worker alone supplies a single public actor before the first hosted frame', async (t) => {
  const doc = await documentApp(t)
  for (const packets of [
    [], [{ actor: '' }], [{ actor: 'a\n' }], [{ actor: 'a'.repeat(65) }], [{ actor: 9 }],
    [{ actor: 'member', id: 'secret' }], [{ actor: 'member' }, { actor: 'member' }],
  ]) {
    await assert.rejects(doc.open(...packets), failure('INVALID_RESPONSE'))
    assert.ok(doc.ended())
  }
  await assert.rejects(doc.open({ code: 'FORBIDDEN' }), failure('FORBIDDEN'))
  await assert.rejects(doc.open({ actor: 'member' }, { code: 'EXPIRED' }), failure('EXPIRED'))
})

test('a hosted actor disappears before close, failure or group revocation observers can reenter', async (t) => {
  const doc = await documentApp(t)
  for (const stop of [
    (app) => app.close(), () => doc.emit({ code: 'FORBIDDEN' }), () => doc.end('EXPIRED'),
    () => doc.emit({ actor: 'other' }), () => doc.emit({ code: 'WORKER_FAILED' }),
  ]) {
    const app = await doc.open({ actor: 'A_9' })
    assert.deepEqual(Object.keys(app).sort(), ['actor', 'close', 'confirmed', 'controller', 'flows'])
    assert.ok(Object.isFrozen(app))
    assert.throws(() => { app.actor = 'other' }, TypeError)
    const values = []
    app.controller.watch((frame) => values.push([app.actor, Object.keys(frame)]))
    stop(app)
    assert.deepEqual(values, [['A_9', ['desk', 'map']], [undefined, []]])
    assert.equal(app.actor, undefined)
    assert.ok(doc.ended())
    await app.close()
  }
})

test('anonymous applications need no actor packet and expose no actor property', async (t) => {
  const doc = await documentApp(t, false)
  const app = await doc.open()
  assert.equal('actor' in app, false)
  assert.equal('connection' in app, false)
  await app.close()
  await assert.rejects(doc.open({ actor: 'unknown' }), failure('INVALID_RESPONSE'))
})

test('only followed modules may report a link, without issuing or settling a command', async (t) => {
  const doc = await documentApp(t, true, true)
  const app = await doc.open({ actor: 'A_9', connection: { desk: 'online' } })
  t.after(() => app.close())
  const { connection, controller } = app
  assert.equal(connection.send, undefined)
  const first = controller.getSnapshot()
  const seen = []
  connection.watch((value) => seen.push(value?.desk))
  const call = controller.send(first.desk.actions[0])
  await new Promise(setImmediate)
  const pending = controller.getSnapshot()
  assert.equal(pending.desk.busy, true)
  doc.emit({ connection: { desk: 'reconnecting' } })
  assert.equal(controller.getSnapshot(), pending)
  assert.deepEqual(connection.getServerSnapshot(), { desk: 'online' })
  assert.deepEqual(connection.getSnapshot(), { desk: 'reconnecting' })
  doc.emit(doc.packet('desk', { kind: 'view', seq: 2, settles: 1, view: {
    ...first.desk, revision: '2', rows: [{ sequence: 2 }],
  } }))
  doc.emit({ connection: { desk: 'online' } })
  doc.emit(doc.packet('desk', { kind: 'result', seq: 3, call: 1, at: 2 }))
  const receipt = await call
  assert.equal(receipt.rows[0].sequence, 2)
  assert.equal(controller.isCurrent(receipt), true)
  assert.deepEqual(seen, ['online', 'reconnecting', 'online'])
})

test('both Readers and the actor retire before any reentrant terminal notification', async (t) => {
  const doc = await documentApp(t, true, true)
  for (const stop of [(app) => app.close(), () => doc.end('EXPIRED'), () => doc.emit({ code: 'FORBIDDEN' })]) {
    const app = await doc.open({ actor: 'A_9', connection: { desk: 'online' } })
    const { controller, connection } = app
    const seen = []
    const observe = () => seen.push([app.actor, controller.getSnapshot(), connection.getSnapshot(), connection.getServerSnapshot()])
    controller.subscribe(observe)
    connection.subscribe(observe)
    stop(app)
    doc.emit({ connection: { desk: 'online' } })
    assert.deepEqual(seen, Array(2).fill([undefined, {}, undefined, undefined]))
    assert.equal(connection.getSnapshot(), undefined)
  }
})

test('a late connection Reader sees the current delay without changing the view or its first value', async (t) => {
  const doc = await documentApp(t, true, true)
  const app = await doc.open({ actor: 'A', connection: { desk: 'online' } })
  t.after(() => app.close())
  const { controller, connection } = app
  const before = controller.getSnapshot()
  connection.watch(() => {})()
  doc.emit({ connection: { desk: 'delayed' } })
  const seen = []
  connection.watch((state) => seen.push(state?.desk))
  assert.deepEqual(seen, ['delayed'])
  assert.equal(controller.getSnapshot(), before)
  assert.equal(connection.getServerSnapshot().desk, 'online')
  doc.end('EXPIRED')
  assert.deepEqual(seen, ['delayed', undefined])
  assert.equal(connection.getServerSnapshot(), undefined)
  const next = await doc.open({ actor: 'B', connection: { desk: 'delayed' } })
  assert.equal(next.connection.getSnapshot().desk, 'delayed')
  await next.close()
})

test('the link report must exactly cover followed modules from the first message onwards', async (t) => {
  const doc = await documentApp(t, true, true)
  for (const connection of [undefined, {}, { desk: 'stale' }, { desk: 'online', map: 'online' }]) {
    await assert.rejects(doc.open({ actor: 'A', connection }), failure('INVALID_RESPONSE'))
    const app = await doc.open({ actor: 'A', connection: { desk: 'reconnecting' } })
    doc.emit({ connection })
    assert.equal(app.actor, undefined)
    assert.deepEqual(app.controller.getSnapshot(), {})
  }
})

test('only an unmapped public read accepts and requires an endpoint', async (t) => {
  globals(t, { location: new URL('https://app.example/') })
  const { default: binding } = await load('binding')
  for (const [host, external] of [[{ version: 1 }, false], [{ version: 1 }, true], [undefined, true], [undefined, false]]) {
    Object.assign(binding, { host, external })
    const { readOptions } = await import(pathToFileURL(join(dir, 'options.mjs')) + '?' + !!host + external)
    for (const field of ['actor', 'grants', 'scope', 'host', 'session', 'buildId'])
      assert.throws(() => readOptions({ [field]: 'injected' }), failure('INVALID_INPUT'))
    const endpointFailure = (e) => failure('INVALID_INPUT')(e) && e.path === '$.endpoint'
    if (external) assert.throws(() => readOptions({ lang: 'ko' }), endpointFailure)
    else assert.deepEqual(readOptions({ lang: 'ko' }), { lang: 'ko' })
    for (const endpoint of ['', null, '//outside', '/q?private=secret', 1])
      assert.throws(() => readOptions({ endpoint }), endpointFailure)
    assert.throws(() => readOptions({ get endpoint() { assert.fail('accessor') } }), endpointFailure)
    assert.throws(() => readOptions({ lang: 'other' }), (e) => failure('INVALID_INPUT')(e) && !e.path)
    if (!external) {
      assert.throws(() => readOptions({ endpoint: '/override' }), endpointFailure)
      assert.throws(() => readOptions({ endpoint: undefined }), endpointFailure)
    } else assert.deepEqual(readOptions({ endpoint: '/public' }), { endpoint: '/public', lang: 'en' })
  }
})

test('public POSTs retain their origin under no-referrer and never inherit hosted headers', async () => {
  const { effectPost } = await load('options')
  const { signal } = new AbortController()
  const effect = { action: 'stock.read', input: { id: 'ink' }, ticket: 12, actor: 'injected' }
  const hosted = effectPost(effect, signal)
  hosted.headers['X-Kkwari-Session'] = 'bound'
  const request = effectPost(effect, signal)
  assert.deepEqual(request, {
    method: 'POST', mode: 'same-origin', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
    referrerPolicy: 'strict-origin', headers: { 'content-type': 'application/json' },
    body: '{"action":"stock.read","input":{"id":"ink"}}', signal,
  })
})

function scenario(t, routes = { desk: task }) {
  const life = new AbortController()
  const { signal } = life
  const host = { version: 1, session: '/who', effects: '/dispatch', modules: structuredClone(routes) }
  if (Object.values(routes).some((r) => r.follow === 'ws')) host.socket = '/socket'
  if (Object.values(routes).some((r) => r.follow === 'sse')) host.events = '/feed'
  const binding = {
    host, recoveries: ['desk.lookup'],
    commands: [{ module: 'desk', action: 'desk.pull', access: 'read', requestSchema: { properties: {} } }],
  }
  const identity = {
    protocol: 'kkwari.session/1', actor: 'A_9', id: 'login-1',
    permissions: Object.fromEntries(Object.keys(routes).map((name) => [name, ['member']])),
  }
  const core = {
    planEffect: (action) => ({ action, input: {} }),
    decode(mode, bytes) {
      assert.equal(mode, 'json')
      assert.ok(bytes instanceof Uint8Array)
      return JSON.parse(new TextDecoder().decode(bytes))
    },
  }
  const tasks = Object.keys(routes).map((module) => ({ module, core }))
  const joint = { host, binding, core, identity, tasks, signal, calls: [], events: [], links: {}, bound: {}, denied: new Set() }
  const stop = (reason) => life.abort(reason)
  t.after(() => stop('CLOSED'))
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    joint.calls.push({ path, ...options })
    if (path === '/who') return joint.session?.() ?? Response.json(identity)
    assert.equal(path, '/dispatch')
    joint.events.push(JSON.parse(options.body).action)
    return joint.request?.(options) ?? Response.json(fact(1))
  })
  signal.connect = (config) => {
    joint.connection = config
    return {
      start() { joint.events.push('ready') },
      follow(name, hint, end, online) {
        joint.links[name] = { hint, end, online }
        hint(joint.initial ?? 1)
        online(true)
        return () => { delete joint.links[name] }
      },
      perform: (effect, cancel, name) => joint.ws(effect, cancel, name),
    }
  }
  async function bind({ module }, options) {
    joint.events.push('bind ' + module)
    joint.bound[module] = options
    if (joint.failBind === module) throw new KkwariError('NOT_ALLOWED')
    let n = 0, sequence = 0
    const frame = () => ({
      protocol: viewProtocol, revision: String(++n), lang: 'en', columns: [], busy: false,
      rows: sequence ? [{ sequence }] : [],
      ...(joint.code && { code: joint.code }),
      actions: joint.denied.has(module) ? [] : [
        { action: module + '.pull', access: 'read' },
        { action: module + '.edit', access: 'local' },
        { action: module + '.save', access: 'write' },
      ].filter((a) => !joint.paused || a.access === 'local'),
    })
    const owner = channel(frame(), async ({ action, input }) => {
      if (action.endsWith('.edit')) joint.edit?.()
      else {
        const effect = { action, input: joint.arguments?.(action, input) ?? input, afterMs: 0 }
        const reply = await options.perform({ ...effect, ...joint.changed }, signal)
        joint.last = reply
        if (reply.data) sequence = reply.data.sequence
      }
      owner.commit(frame())
      return owner.controller.getSnapshot()
    })
    signal.addEventListener('abort', () => owner.end(signal.reason), { once: true })
    return { ...owner, close: () => owner.end('CLOSED') }
  }
  joint.reports = []
  const onConnection = (value) => joint.reports.push(value)
  joint.open = async () => {
    const result = await openSession({ binding, tasks, bind, signal, stop, onConnection })
    assert.deepEqual(Object.keys(result).sort(), ['actor', 'owners'])
    assert.equal(result.actor, identity.actor)
    return result.owners
  }
  return joint
}

test('the whole session and every bound entry must pass before connecting or dispatching', async (t) => {
  const s = scenario(t, { desk: task, map: { ...task, open: 'map.pull', refresh: 'map.pull' } })
  const valid = structuredClone(s.identity)
  for (const patch of [
    { id: 'bad\n' }, { actor: 'a'.repeat(65) }, { extra: true }, { protocol: 'other/1' },
    { permissions: { desk: ['member'] } }, { permissions: { ...valid.permissions, extra: [] } },
    { permissions: { ...valid.permissions, desk: ['member', 'member'] } },
    { permissions: { ...valid.permissions, map: ['admin'] } },
  ]) {
    s.session = () => Response.json({ ...valid, ...patch })
    await assert.rejects(s.open(), KkwariError)
  }
  assert.deepEqual(s.events, [])
  s.session = () => Response.json(valid)
  s.denied.add('map')
  await assert.rejects(s.open(), failure('FORBIDDEN'))
  assert.deepEqual(s.events, ['bind desk', 'bind map'])
  assert.ok(s.calls.every(({ path }) => path === '/who'))
})

test('host paths are fixed same-origin segments before any request', async (t) => {
  const s = scenario(t)
  for (const key of ['session', 'effects', 'socket']) {
    const before = s.host[key]
    for (const path of ['//other', '/a/../b', '/api?x', '/x\n', '/a%2fb', '/' + 'x'.repeat(256)]) {
      s.host[key] = path
      await assert.rejects(s.open(), failure('INCOMPATIBLE'))
    }
    s.host[key] = before
  }
  assert.equal(s.calls.length, 0)
})

test('a denied blank manual binding preserves Rust NOT_ALLOWED and prevents all opening effects', async (t) => {
  const s = scenario(t, { desk: task, bins: { scope: 'propose', grants: ['clerk'] } })
  s.identity.permissions.bins = []
  s.failBind = 'bins'
  await assert.rejects(s.open(), failure('NOT_ALLOWED'))
  assert.deepEqual(s.events, ['bind desk', 'bind bins'])
  assert.deepEqual(s.calls.map(({ path }) => path), ['/who'])
})

test('manual, anonymous and one-shot tasks share a single login and never open a stream', async (t) => {
  const s = scenario(t, {
    desk: { scope: 'propose', grants: ['member'] },
    map: { scope: 'review', grants: ['member'], open: 'map.pull', input: { span: 3 } },
  })
  s.tasks.push({ module: 'plain', core: s.core })
  const [desk, map] = await s.open()
  assert.deepEqual(s.reports, [])
  assert.deepEqual(s.events, ['bind desk', 'bind map', 'bind plain', 'map.pull'])
  assert.deepEqual(desk.controller.getSnapshot().rows, [])
  assert.equal(map.controller.getSnapshot().rows[0].sequence, 1)
  assert.equal(s.bound.desk.scope, 'propose')
  assert.equal(s.bound.plain, undefined)
  const [login, post] = s.calls
  assert.equal(login.path, '/who')
  assert.equal(post.method, 'POST')
  assert.equal(post.referrerPolicy, 'strict-origin')
  assert.deepEqual(JSON.parse(post.body), { action: 'map.pull', input: { span: 3 } })
  assert.equal(new Headers(post.headers).get('X-Kkwari-Session'), 'login-1')
  for (const call of s.calls) {
    assert.equal(call.credentials, 'same-origin')
    assert.equal(call.mode, 'same-origin')
    assert.equal(call.redirect, 'error')
    assert.equal(call.cache, 'no-store')
  }
})

test('one socket event cannot report a half-connected pair of modules', async (t) => {
  const s = scenario(t, { desk: task, map: { ...task, open: 'map.pull', refresh: 'map.pull' } })
  await s.open()
  const both = { desk: 'online', map: 'online' }
  assert.deepEqual(s.reports, [both])
  const { desk, map } = s.links
  map.online(false)
  desk.online(false)
  await Promise.resolve()
  desk.online(true)
  map.online(true)
  await Promise.resolve()
  assert.deepEqual(s.reports, [both, { desk: 'reconnecting', map: 'reconnecting' }, both])
  map.online(false)
  desk.end('EXPIRED')
  await Promise.resolve()
  assert.equal(s.reports.length, 3)
})

test('reconnecting at the same sequence never converts an unrelated command error to a delay', async (t) => {
  const s = scenario(t)
  const [{ controller: c }] = await s.open()
  s.code = 'NOT_ALLOWED'
  await c.send(c.getSnapshot().actions[1])
  const { hint, online } = s.links.desk
  online(false)
  await Promise.resolve()
  hint(1)
  online(true)
  await new Promise(setImmediate)
  assert.equal(c.getSnapshot().code, 'NOT_ALLOWED')
  assert.deepEqual(s.reports, [{ desk: 'online' }, { desk: 'reconnecting' }, { desk: 'online' }])
  assert.equal(s.calls.length, 2)
})

test('stalled opening catch-up starts delayed and a socket retry recovers without HTTP fallback', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const s = scenario(t, { desk: { ...task, via: 'ws' } })
  s.initial = 2
  s.ws = () => fact(1)
  const [{ controller: c }] = await s.open()
  assert.equal(c.getSnapshot().rows[0].sequence, 1)
  assert.deepEqual(s.reports.at(-1), { desk: 'delayed' })
  await new Promise(setImmediate)
  let lost = 0
  s.ws = () => { lost++; throw new KkwariError('DISCONNECTED') }
  t.mock.timers.tick(1000)
  await new Promise(setImmediate)
  assert.equal(lost, 1)
  assert.deepEqual(s.reports.at(-1), { desk: 'delayed' })
  s.ws = () => fact(2)
  t.mock.timers.tick(250)
  await new Promise(setImmediate)
  assert.equal(c.getSnapshot().rows[0].sequence, 2)
  assert.deepEqual(s.reports.at(-1), { desk: 'online' })
  assert.deepEqual(s.calls.map((r) => r.path), ['/who'])
})

test('a pending read alone stays online, but a reconnect behind its target must wait for a new frame', async (t) => {
  const s = scenario(t, { desk: task, other: { scope: 'review', grants: ['member'] } })
  await s.open()
  const { hint, online, end } = s.links.desk
  const held = Promise.withResolvers()
  s.request = () => held.promise
  online(true)
  hint(2)
  await new Promise(setImmediate)
  assert.deepEqual(s.reports, [{ desk: 'online' }])
  online(false)
  online(false)
  await Promise.resolve()
  online(true)
  await Promise.resolve()
  end('FORBIDDEN')
  online(false)
  held.resolve(Response.json(fact(2)))
  await new Promise(setImmediate)
  assert.deepEqual(s.reports, [{ desk: 'online' }, { desk: 'reconnecting' }, { desk: 'delayed' }])
})

test('failed reads survive retries, reconnect and stale replies until the required frame is delivered', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const s = scenario(t, { desk: task, map: { ...task, open: 'map.pull', refresh: 'map.pull' } })
  const [{ controller: c }] = await s.open()
  const { hint, online } = s.links.desk
  const healthy = { desk: 'online', map: 'online' }
  const delayed = { ...healthy, desk: 'delayed' }
  const tick = async (ms = 0) => {
    t.mock.timers.tick(ms)
    await new Promise(setImmediate)
  }
  s.request = () => Response.json(fact(2))
  hint(2)
  await tick()
  assert.deepEqual(s.reports, [healthy])
  assert.equal(c.getSnapshot().rows[0].sequence, 2)
  const stale = c.getSnapshot().actions[2]
  s.request = () => new Response(null, { status: 503 })
  hint(3)
  await tick()
  await tick(250)
  assert.deepEqual(s.reports, [healthy, delayed])
  await assert.rejects(c.send(stale), failure('STALE_VIEW'))
  const held = Promise.withResolvers()
  s.request = () => held.promise
  await tick(500)
  online(false)
  await tick()
  const offline = { ...healthy, desk: 'reconnecting' }
  assert.deepEqual(s.reports.at(-1), offline)
  hint(4)
  online(true)
  await tick()
  assert.deepEqual(s.reports.at(-1), delayed)
  s.request = () => Response.json(fact(2))
  held.resolve(Response.json(fact(3)))
  await tick()
  assert.equal(c.getSnapshot().rows[0].sequence, 2)
  assert.deepEqual(s.reports, [healthy, delayed, offline, delayed])
  const seen = []
  const off = c.watch((frame) => seen.push([frame.rows[0].sequence, s.reports.at(-1).desk]))
  s.request = () => Response.json(fact(4))
  await tick(1000)
  off()
  assert.deepEqual(seen, [[2, 'delayed'], [4, 'delayed']])
  assert.deepEqual(s.reports, [healthy, delayed, offline, delayed, healthy])
})

test('a refresh that makes no progress is delayed until caught up, except during an intentional pause', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const s = scenario(t)
  const [{ controller: c }] = await s.open()
  s.links.desk.hint(2)
  await new Promise(setImmediate)
  assert.deepEqual(s.reports, [{ desk: 'online' }, { desk: 'delayed' }])
  s.edit = () => { s.paused = true }
  await c.send(c.getSnapshot().actions.find((a) => a.access === 'local'))
  s.links.desk.hint(3)
  t.mock.timers.tick(5000)
  await new Promise(setImmediate)
  assert.deepEqual(s.reports.at(-1), { desk: 'online' })
  assert.equal(c.getSnapshot().rows[0].sequence, 1)
  assert.equal(s.calls.length, 3)
})

test('a late failed read cannot mark a paused workflow delayed', async (t) => {
  const s = scenario(t)
  const [{ controller: c }] = await s.open()
  const held = Promise.withResolvers()
  s.request = () => held.promise
  s.links.desk.hint(2)
  await new Promise(setImmediate)
  s.edit = () => { s.paused = true }
  await c.send(c.getSnapshot().actions.find((a) => a.access === 'local'))
  held.resolve(new Response(null, { status: 503 }))
  await new Promise(setImmediate)
  assert.equal(s.calls.length, 3)
  assert.deepEqual(s.reports, [{ desk: 'online' }])
  assert.equal(c.getSnapshot().rows[0].sequence, 1)
})

test('a delayed observation permits local work, fences writes and drops superseded bytes without a UI', async (t) => {
  const s = scenario(t)
  const [{ controller: c }] = await s.open()
  assert.deepEqual(s.events, ['bind desk', 'ready', 'desk.pull'])
  assert.deepEqual(s.bound.desk.grants, ['member'])
  const before = c.getSnapshot()
  const pending = Promise.withResolvers(), started = Promise.withResolvers()
  s.request = () => { started.resolve(); return pending.promise }
  s.links.desk.hint(2)
  await started.promise
  const restricted = c.getSnapshot()
  assert.deepEqual(restricted.actions.map((a) => a.access), ['local'])
  await assert.rejects(c.send(before.actions[2]), failure('STALE_VIEW'))
  await c.send(restricted.actions[0])
  assert.equal(s.calls.length, 3)
  s.links.desk.hint(3)
  s.links.desk.hint(2)
  s.request = () => Response.json(fact(3))
  pending.resolve(Response.json(fact(2)))
  await new Promise(setImmediate)
  const seen = []
  c.watch((frame) => seen.push(frame.rows[0].sequence))()
  assert.deepEqual(seen, [3])
  assert.equal(s.calls.length, 4)
  const held = c.getSnapshot().actions[2]
  s.links.desk.online(false)
  assert.deepEqual(c.getSnapshot().actions.map((a) => a.access), ['local'])
  s.links.desk.online(true)
  await assert.rejects(c.send(held), failure('STALE_VIEW'))
})

test('reconnect compares the binding id, actor and exact grant set, independent of order', async (t) => {
  for (const patch of [{ id: 'login-2' }, { actor: 'other' }, { permissions: { desk: ['member'] } }]) {
    const s = scenario(t)
    s.identity.permissions.desk.push('editor')
    const [{ controller: c }] = await s.open()
    s.identity.permissions.desk.reverse()
    await s.connection.authorize()
    Object.assign(s.identity, patch)
    await assert.rejects(s.connection.authorize(), failure('FORBIDDEN'))
    assert.equal(s.signal.reason, 'FORBIDDEN')
    assert.deepEqual(c.getSnapshot().rows, [])
  }
})

test('a missing schema or denied Rust plan cannot trigger a live or guessed request', async (t) => {
  for (const missing of [true, false]) {
    const s = scenario(t)
    if (missing) delete s.binding.commands[0].requestSchema
    let planned = 0
    s.core.planEffect = () => { planned++; return null }
    const [{ controller: c }] = await s.open()
    s.links.desk.hint(2)
    await new Promise(setImmediate)
    assert.equal(planned, missing ? 0 : 1)
    assert.equal(s.calls.length, 2)
    assert.deepEqual(c.getSnapshot().actions.map((a) => a.access), ['local'])
  }
})

test('the next eligible plan catches up once after a temporary denial', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const s = scenario(t)
  const [{ controller: c }] = await s.open()
  const allowed = s.core.planEffect
  s.core.planEffect = () => null
  s.links.desk.hint(2)
  await new Promise(setImmediate)
  assert.equal(s.calls.length, 2)
  s.core.planEffect = allowed
  s.request = () => Response.json(fact(2))
  t.mock.timers.tick(5000)
  await new Promise(setImmediate)
  assert.equal(s.calls.length, 3)
  assert.equal(c.getSnapshot().rows[0].sequence, 2)
})

test('a local pause finishes while a stateful Rust-planned observation is still in transit', async (t) => {
  const s = scenario(t)
  s.binding.commands[0].requestSchema = { properties: { minutes: { type: 'integer' } } }
  s.arguments = () => ({ minutes: 5 })
  s.core.planEffect = (action) => ({ action, input: { minutes: 5 } })
  s.edit = () => { s.paused = true }
  const [{ controller: c }] = await s.open()
  const delayed = Promise.withResolvers()
  s.request = () => delayed.promise
  s.links.desk.hint(2)
  await new Promise(setImmediate)
  assert.deepEqual(JSON.parse(s.calls[2].body), { action: 'desk.pull', input: { minutes: 5 } })
  const pause = c.send(c.getSnapshot().actions.find((a) => a.access === 'local')).catch((e) => e.code)
  await new Promise(setImmediate)
  const settledBeforeReply = s.paused
  delayed.resolve(Response.json(fact(2)))
  await new Promise(setImmediate)
  assert.equal(settledBeforeReply, true)
  assert.equal((await pause).rows[0].sequence, 1)
  assert.equal(c.getSnapshot().rows[0].sequence, 1)
  assert.equal(s.calls.length, 3)
})

test('a prepared response belongs only to the exact live action, arguments and zero delay', async (t) => {
  for (const changed of [{ action: 'desk.save' }, { input: { span: 6 } }, { afterMs: 1 }]) {
    const s = scenario(t)
    s.binding.commands[0].requestSchema = { properties: { span: { type: 'integer' } } }
    s.core.planEffect = (action) => ({ action, input: { span: 5 } })
    s.arguments = () => ({ span: 5 })
    const [{ controller: c }] = await s.open()
    s.changed = changed
    s.request = () => Response.json(fact(2))
    s.links.desk.hint(2)
    await new Promise(setImmediate)
    assert.deepEqual(s.last, { kind: 'failure', code: 'INVALID_RESPONSE' })
    assert.equal(c.getSnapshot().rows[0].sequence, 1)
    assert.deepEqual(s.calls.slice(1).map((call) => JSON.parse(call.body).input), [{ span: 5 }, { span: 5 }])
  }
})

test('a known newer revision fences a write even before the live refresh enters its queue', async (t) => {
  const s = scenario(t)
  s.binding.commands[0].requestSchema = { properties: { span: { type: 'integer' } } }
  s.arguments = () => ({ span: 5 })
  s.core.planEffect = (action) => ({ action, input: { span: 5 } })
  const [{ controller: c }] = await s.open()
  const stale = c.getSnapshot().actions[2]
  s.request = () => Response.json(fact(2))
  s.links.desk.hint(2)
  await assert.rejects(c.send(stale), failure('STALE_VIEW'))
  await new Promise(setImmediate)
  assert.deepEqual(s.events, ['bind desk', 'ready', 'desk.pull', 'desk.pull'])
  assert.equal(c.getSnapshot().rows[0].sequence, 2)
})

test('a superseded observation can still revoke a whole application', async (t) => {
  const s = scenario(t, { desk: task, other: { scope: 'review', grants: ['member'] } })
  const owners = await s.open()
  const pending = Promise.withResolvers(), started = Promise.withResolvers()
  s.request = () => { started.resolve(); return pending.promise }
  s.links.desk.hint(2)
  await started.promise
  s.links.desk.hint(3)
  pending.resolve(Response.json({ kind: 'failure', code: 'FORBIDDEN' }))
  await new Promise(setImmediate)
  assert.equal(s.signal.reason, 'FORBIDDEN')
  assert.equal(s.calls.length, 3)
  assert.deepEqual(s.links, {})
  for (const { controller } of owners) {
    assert.deepEqual(controller.getSnapshot().rows, [])
    assert.deepEqual(controller.getSnapshot().actions, [])
  }
})

test('a terminal stream event wins over an outstanding manual reply', async (t) => {
  const s = scenario(t)
  const [{ controller: c }] = await s.open()
  const pending = Promise.withResolvers(), started = Promise.withResolvers()
  s.request = () => { started.resolve(); return pending.promise }
  const prior = c.getSnapshot().actions[0]
  const reply = c.send(prior)
  await started.promise
  s.links.desk.end('EXPIRED')
  pending.resolve(Response.json(fact(2)))
  await assert.rejects(reply, failure('EXPIRED'))
  assert.equal(s.signal.reason, 'EXPIRED')
  assert.deepEqual(c.getSnapshot().rows, [])
  await assert.rejects(c.send(prior), failure('EXPIRED'))
  assert.equal(s.calls.length, 3)
})

test('a retired session never starts a login or revives a pending reconnect', async (t) => {
  const s = scenario(t)
  await s.open()
  const pending = Promise.withResolvers()
  s.session = () => pending.promise
  const { authorize } = s.connection
  const reconnect = authorize()
  assert.deepEqual(s.calls.map(({ path }) => path), ['/who', '/dispatch', '/who'])
  s.links.desk.end('EXPIRED')
  pending.resolve(Response.json(s.identity))
  await assert.rejects(reconnect, failure('EXPIRED'))
  await assert.rejects(authorize(), failure('EXPIRED'))
  await assert.rejects(s.open(), failure('EXPIRED'))
  assert.equal(s.calls.length, 3)
})

test('only a Rust-issued recovery can use WS fallback, and permission loss retires all tasks', async (t) => {
  const s = scenario(t, { desk: { ...task, via: 'ws' }, notes: { scope: 'review', grants: ['member'] } })
  const effects = []
  s.ws = ({ action }, _, name) => { effects.push([name, action]); return fact(1) }
  const [desk, notes] = await s.open()
  assert.deepEqual(s.connection.recoveries, ['desk.lookup'])
  assert.deepEqual(effects, [['desk', 'desk.pull']])
  await s.bound.desk.perform({ action: 'other.prefix', input: {} }, s.signal)
  assert.deepEqual(effects.at(-1), ['desk', 'other.prefix'])
  s.ws = () => { throw new KkwariError('DISCONNECTED') }
  const perform = s.bound.desk.perform
  const save = { action: 'desk.save', input: { reference: 'r1' } }
  assert.deepEqual(await perform(save, s.signal), { kind: 'failure', code: 'TRANSPORT' })
  assert.deepEqual(await s.connection.request(save, s.signal), { kind: 'failure', code: 'TRANSPORT' })
  assert.equal(s.calls.length, 1)
  assert.deepEqual(await s.connection.request({ ...save, action: 'desk.lookup' }, s.signal), fact(1))
  assert.equal(s.calls.length, 2)
  s.ws = () => ({ kind: 'failure', code: 'FORBIDDEN' })
  await assert.rejects(perform(save, s.signal), failure('FORBIDDEN'))
  assert.equal(s.signal.reason, 'FORBIDDEN')
  for (const owner of [desk, notes]) assert.deepEqual(owner.controller.getSnapshot().actions, [])
})

test('HTTP and socket fallback require a final status before closing a receipt', async (t) => {
  const s = scenario(t, { desk: task, notes: { ...task, open: 'notes.pull', refresh: 'notes.pull', via: 'ws' } })
  s.binding.recoveries.push('notes.audit')
  s.ws = () => fact(1)
  await s.open()
  const stale = { kind: 'failure', code: 'STALE_RESOURCE' }
  const missing = { kind: 'failure', code: 'NOT_FOUND' }
  const invalid = { kind: 'failure', code: 'INVALID_RESPONSE' }
  for (const [action, send] of [['desk.lookup', s.bound.desk.perform], ['notes.audit', s.connection.request]]) {
    for (const [status, body, expected] of [
      [404, stale, invalid], [200, stale, invalid], [202, fact(2), invalid],
      [503, stale, { kind: 'failure', code: 'TRANSPORT' }],
      [409, stale, stale], [404, missing, missing], [200, fact(2), fact(2)],
    ]) {
      s.request = () => Response.json(body, { status })
      assert.deepEqual(await send({ action, input: { reference: 'r1' } }, s.signal), expected, action + ' ' + status)
    }
  }
})

test('conflict observations survive 409, 5xx stays uncertain, and 401/403 end the app', async (t) => {
  for (const status of [401, 403]) {
    const s = scenario(t)
    await s.open()
    const send = () => s.bound.desk.perform({ action: 'desk.save', input: {} }, s.signal)
    const conflict = { kind: 'failure', code: 'STALE_RESOURCE' }
    s.request = () => Response.json(conflict, { status: 409 })
    assert.deepEqual(await send(), conflict)
    s.request = () => Response.json(fact(2), { status: 503 })
    assert.deepEqual(await send(), { kind: 'failure', code: 'TRANSPORT' })
    s.request = () => new Response(null, { status })
    await assert.rejects(send(), failure('FORBIDDEN'))
    const count = s.calls.length
    await assert.rejects(send())
    assert.equal(s.calls.length, count)
    assert.equal(s.signal.reason, 'FORBIDDEN')
  }
})
