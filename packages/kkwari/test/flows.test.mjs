// Exercise the document owner, immutable controllers and real stream codec.
// Only the Worker is replaced here. Its publications and receipts below are
// independent of the catalogue used to generate the browser API.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { getEventListeners } from 'node:events'
import { createRequire } from 'node:module'
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { surface } from '../types.mjs'
import { block } from '../../../scripts/framework/guides.mjs'

const dir = mkdtempSync(join(tmpdir(), 'kkwari flows '))
after(() => rmSync(dir, { recursive: true, force: true }))
cpSync(new URL('../sdk/', import.meta.url), dir, { recursive: true })
for (const name of ['runtime/app', 'runtime/controller', 'runtime/host', 'runtime/operation', 'runtime/stream',
  'adapters/realtime', 'adapters/stream-codec', 'adapters/recovery'])
  cpSync(new URL('../../../' + name + '.mjs', import.meta.url), join(dir, name + '.mjs'))

const empty = { type: 'object', properties: {}, required: [] }
const task = {
  output: { properties: { state: { properties: {
    count: { type: 'integer' }, detail: { type: 'string' }, withheld: { type: 'boolean' },
  } } } },
  review: empty,
  view: { columns: [
    { path: 'state.count', grant: 'reader' },
    { path: 'state.detail', grant: 'editor' },
    { path: 'state.withheld', grant: 'admin' },
  ] },
}
const host = {
  version: 1,
  modules: {
    desk: { scope: 'review', grants: ['reader', 'editor'], open: 'items.fetch', refresh: 'items.pull' },
    inbox: { scope: 'review', grants: ['reader', 'editor'], open: 'mail.fetch' },
    constructor: { scope: 'review', grants: ['reader'] },
  },
}
function command(module, action, access = 'read', recover, grant = 'reader') {
  return { module, action, access, grant, recover, inputSchema: empty, scopes: ['review'], phases: ['blank'] }
}
const catalog = {
  modules: { desk: task, inbox: task, constructor: task },
  profiles: [{ profile: 'any' }],
  commands: [
    command('desk', 'items.fetch'), command('desk', 'items.pull'),
    command('desk', 'items.submit', 'write', 'items.lookup', 'editor'),
    command('desk', 'items.lookup'),
    command('desk', 'items.remove', 'write', 'items.audit', 'editor'),
    command('desk', 'items.audit'),
    command('desk', 'items.status'),
    command('desk', 'items.edit', 'local'),
    command('desk', 'inventory.edit', 'local', undefined, 'admin'),
    command('inbox', 'mail.fetch'),
    command('inbox', 'mail.reply', 'write', 'mail.lookup', 'editor'),
    command('inbox', 'mail.lookup'),
    ...['then', 'toJSON', 'valueOf', 'toString', 'constructor'].map((key) => command('constructor', 'safe.' + key)),
  ],
}
const { binding, types } = surface(catalog, 'a'.repeat(64), host)
writeFileSync(join(dir, 'binding.mjs'), 'export default ' + JSON.stringify(binding))
const { startKkwari } = await import(pathToFileURL(join(dir, 'index.mjs')))
const read = (action) => ({ action, access: 'read', inputSchema: empty })
const write = (action) => ({ action, access: 'write', inputSchema: empty })
const ready = () => [read('items.fetch'), read('items.pull'), read('items.status'), write('items.submit'),
  { action: 'items.edit', access: 'local', inputSchema: empty }]
const inbox = () => [read('mail.fetch'), write('mail.reply')]
const unknown = (action = 'items.lookup') => [[read(action)], 'TRANSPORT']

async function start(t) {
  let worker
  const calls = []
  const sequence = new Map()
  for (const [key, value] of Object.entries({
    document: { defaultView: new EventTarget() },
    Worker: class {
      constructor() { worker = this }
      postMessage({ module, bytes }) {
        if (bytes) calls.push({ module, ...JSON.parse(bytes) })
      }
      terminate() {}
    },
  })) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { value, configurable: true })
    t.after(() => prior ? Object.defineProperty(globalThis, key, prior) : delete globalThis[key])
  }
  function emit(module, event) {
    const seq = (sequence.get(module) ?? 0) + 1
    sequence.set(module, seq)
    const packet = JSON.stringify({ protocol: 'kkwari.stream/1', id: module, seq, ...event })
    worker.onmessage?.({ data: { module, packet } })
    return seq
  }
  function show(module, actions, code, { revision, count, settles } = {}) {
    const n = (sequence.get(module) ?? 0) + 1
    return emit(module, {
      kind: 'view', settles,
      view: { protocol: 'kkwari.view/1', lang: 'en', revision: revision ?? String(n), busy: false,
        columns: [], rows: [{ count: count ?? n }], actions, code },
    })
  }
  function finish(module, actions, code) {
    const { call } = calls.findLast((entry) => entry.module === module)
    const at = show(module, actions, code, { settles: call })
    emit(module, { kind: 'result', at, call })
  }
  const pending = startKkwari()
  worker.onmessage({ data: { actor: 'member' } })
  show('desk', ready())
  show('inbox', inbox())
  show('constructor', ['safe.then', 'safe.toJSON', 'safe.valueOf', 'safe.toString', 'safe.constructor'].map(read))
  const app = await pending
  t.after(() => app.close())
  return { app, calls, show, finish, emit }
}

test('one stable Reader per module, refreshed only by its own publications', async (t) => {
  const { app, calls, show, finish } = await start(t)
  const { desk, inbox } = app.flows
  const first = desk.getSnapshot()
  const observed = []
  const off = desk.watch((view) => observed.push(view))
  const { submit, pull } = first.actions
  for (const value of [app.flows, desk, first, first.actions, submit]) assert.ok(Object.isFrozen(value))
  assert.equal(Object.getPrototypeOf(app.flows), null)
  assert.equal(Object.getPrototypeOf(first.actions), null)
  assert.equal(first.row, first.rows[0])
  assert.equal(first.rows, app.controller.getSnapshot().desk.rows)
  assert.equal(first.refresh, pull)
  assert.equal(inbox.getSnapshot().refresh, inbox.getSnapshot().actions.fetch)
  assert.equal(first.recovery, undefined)
  assert.deepEqual([submit.action, submit.access], ['items.submit', 'write'])
  assert.equal(first.actions.remove, undefined)
  assert.equal(first.actions.constructor, undefined)
  assert.equal(first.actions.edit, undefined)
  assert.equal(first.actions['items.edit'].access, 'local')
  assert.doesNotMatch(types, /inventory\.edit/)
  show('inbox', [], 'UNAVAILABLE')
  assert.equal(inbox.getSnapshot().refresh, undefined)
  assert.equal(desk.getSnapshot(), first)
  assert.deepEqual(observed, [first])
  show('desk', ready(), undefined, { revision: first.revision, count: 7 })
  assert.equal(desk.getSnapshot().actions.submit, submit)
  assert.equal(desk.getSnapshot().row.count, 7)
  assert.equal(desk.getServerSnapshot(), first)
  off()
  const action = submit()
  assert.equal(desk.getSnapshot().busy, true)
  assert.deepEqual(Object.keys(desk.getSnapshot().actions), [])
  assert.equal(desk.getSnapshot().refresh, undefined)
  await assert.rejects(submit(), { code: 'BUSY' })
  await assert.rejects(submit({ other: 1 }), { code: 'STALE_VIEW' })
  finish('desk', ready())
  const receipt = await action
  assert.equal(await app.confirmed(receipt), true)
  assert.equal(await app.confirmed({ ...receipt }), false)
  assert.equal(app.controller.isCurrent(receipt), true)
  await assert.rejects(submit(), { code: 'STALE_VIEW' })
  assert.notEqual(desk.getSnapshot().actions.submit, submit)
  assert.equal(calls.length, 1)
  assert.equal(observed.length, 2)
  let attached
  desk.watch((v) => { attached = v })()
  assert.equal(attached, desk.getSnapshot())
})

test('the action map cannot trigger an implicit command or inherit one', async (t) => {
  const { app, calls, finish } = await start(t)
  const { actions } = app.flows.constructor.getSnapshot()
  assert.equal(actions.then, undefined)
  assert.equal(actions.__proto__, undefined)
  assert.equal(actions.constructor.action, 'safe.constructor')
  assert.equal(await actions, actions)
  JSON.stringify(actions)
  assert.throws(() => String(actions), TypeError)
  assert.equal(calls.length, 0)
  const pending = actions['safe.then']()
  finish('constructor', [])
  assert.equal(await app.confirmed(await pending), true)
  assert.deepEqual(calls.map((c) => c.action), ['safe.then'])
})

test('only an explicit, successful lookup for this submission can confirm its lost result', async (t) => {
  const { app, calls, show, finish } = await start(t)
  const { controller, confirmed, flows: { desk, inbox: other } } = app
  const a = desk.getSnapshot().actions.submit()
  const b = other.getSnapshot().actions.reply()
  finish('desk', ...unknown())
  finish('inbox', ...unknown('mail.lookup'))
  const first = await a
  const second = await b
  const done = []
  const wait = confirmed(first).then((ok) => done.push(ok))
  const abort = new AbortController()
  const detached = confirmed(first, abort.signal)
  abort.abort()
  assert.equal(await detached, false)
  const peer = other.getSnapshot().recovery()
  finish('inbox', inbox())
  await peer
  assert.equal(await confirmed(second), true)
  const lookup = desk.getSnapshot().recovery
  assert.equal(lookup, desk.getSnapshot().actions.lookup)
  assert.equal(desk.getSnapshot().refresh, undefined)
  const retry = lookup()
  finish('desk', ...unknown())
  assert.equal((await retry).code, 'TRANSPORT')
  show('desk', ...unknown())
  await turn()
  assert.deepEqual(done, [])
  const raw = controller.getSnapshot().desk.actions[0]
  const manual = controller.send(raw)
  finish('desk', ready())
  await manual
  await wait
  assert.deepEqual(done, [true])
  assert.equal(controller.isCurrent(first), false)
  assert.equal(first.code, 'TRANSPORT')
  assert.deepEqual(calls.map((c) => c.action), [
    'items.submit', 'mail.reply', 'mail.lookup', 'items.lookup', 'items.lookup',
  ])
})

test('another write’s recovery and a read named status cannot acknowledge the original', async (t) => {
  const { app, finish } = await start(t)
  const { desk } = app.flows
  const first = desk.getSnapshot().actions.submit()
  finish('desk', ...unknown('items.audit'))
  const result = app.confirmed(await first)
  const other = desk.getSnapshot().actions.audit()
  finish('desk', ready())
  await other
  assert.equal(await result, false)
  const second = desk.getSnapshot().actions.submit()
  finish('desk', [read('items.status')], 'UNAVAILABLE')
  assert.equal(await app.confirmed(await second), false)
  assert.equal(desk.getSnapshot().recovery, undefined)
})

for (const code of ['FORBIDDEN', 'EXPIRED', 'CLOSED']) {
  test(code + ' invalidates all readers and pending feedback before cleanup reenters', async (t) => {
    const { app, calls, finish, emit } = await start(t)
    const { desk, inbox } = app.flows
    const held = inbox.getSnapshot().actions.reply
    const pending = desk.getSnapshot().actions.submit()
    finish('desk', ...unknown())
    const receipt = await pending
    const feedback = app.confirmed(receipt)
    const cleanup = []
    let retry
    desk.watch((view) => {
      if (view) return
      cleanup.push(inbox.getSnapshot(), inbox.getServerSnapshot())
      retry = held().catch((e) => e.code)
    })
    if (code === 'CLOSED') await app.close()
    else emit('desk', { kind: 'end', code })
    assert.equal(await feedback, false)
    assert.deepEqual(cleanup, [undefined, undefined])
    assert.equal(await retry, code)
    assert.equal(desk.getSnapshot(), undefined)
    assert.equal(app.flows.inbox, inbox)
    assert.equal(calls.length, 1)
  })
}

test('a reentrant check can finish a controller submission and releases every form listener', async (t) => {
  const { app, calls, finish } = await start(t)
  const { desk } = app.flows
  const lifetime = new AbortController()
  const { signal } = lifetime
  let checking
  const stop = desk.watch((view) => {
    if (view?.recovery) checking = view.recovery()
  }, { signal })
  const offer = app.controller.getSnapshot().desk.actions.find((a) => a.action === 'items.submit')
  const write = app.controller.send(offer)
  finish('desk', ...unknown())
  const receipt = await write
  stop()
  assert.deepEqual(calls.map((c) => c.action), ['items.submit', 'items.lookup'])
  assert.equal(getEventListeners(signal, 'abort').length, 0)
  const feedback = app.confirmed(receipt, signal)
  assert.equal(getEventListeners(signal, 'abort').length, 1)
  finish('desk', ready())
  assert.equal(await app.confirmed(await checking), true)
  assert.equal(await feedback, true)
  assert.equal(getEventListeners(signal, 'abort').length, 0)
})

test('a retired reader cannot render late work or send through a reentrant busy view', async (t) => {
  const { app, calls } = await start(t)
  const { desk } = app.flows
  const prepared = Promise.withResolvers()
  const rendered = []
  const lifetime = new AbortController()
  desk.watchLatest(() => prepared.promise, (value) => rendered.push(value), { signal: lifetime.signal })
  desk.watch((view) => { if (view?.busy) app.close() })
  await assert.rejects(desk.getSnapshot().actions.submit(), { code: 'CLOSED' })
  prepared.resolve('old data')
  await turn()
  assert.ok(rendered.length && rendered.every((value) => value === undefined))
  assert.equal(getEventListeners(lifetime.signal, 'abort').length, 0)
  assert.equal(calls.length, 0)
})

test('the generated host surface preserves grants, access, optional actions and exact lookup names', (t) => {
  let compiler
  try {
    compiler = createRequire(import.meta.url).resolve('typescript/bin/tsc')
  } catch {
    return t.skip('Install repository devDependencies for the TypeScript checks.')
  }
  cpSync(new URL('../../../adapters/controller.d.mts', import.meta.url), join(dir, 'controller.d.mts'))
  writeFileSync(join(dir, 'index.d.mts'), types)
  writeFileSync(join(dir, 'consumer.mts'), `
    import { type Flow, type Receipt, startKkwari } from './index.mjs'
    const app = await startKkwari()
    const view: Flow<'desk'> | undefined = app.flows.desk.getSnapshot()
    if (view) {
      const count: number | undefined = view.row?.count
      const detail: string | undefined = view.row?.detail
      // @ts-expect-error an optional grant cannot promise a value
      const granted: string = view.row!.detail
      // @ts-expect-error a grant outside the ceiling is never visible
      view.row?.withheld
      // @ts-expect-error no ambiguity even when a sibling namespace is outside this grant ceiling
      view.actions.edit
      // @ts-expect-error a command outside the ceiling is not a handle
      view.actions['inventory.edit']
      await view.actions['items.edit']?.()
      const write: 'write' | undefined = view.actions.submit?.access
      const refresh: 'items.pull' | undefined = view.refresh?.action
      const lookup: 'items.lookup' | 'items.audit' | undefined = view.recovery?.action
      const result: Receipt<'desk'> | undefined = await view.recovery?.()
      // @ts-expect-error the lookup uses Rust state
      await view.recovery?.({ reference: 'foreign' })
      // @ts-expect-error use a currently published handle
      await view.refresh()
    }
    const safe = app.flows.constructor.getSnapshot()
    await safe?.actions.constructor?.()
    await safe?.actions['safe.then']?.()
    // @ts-expect-error an automatic JS call must never trigger a command
    safe?.actions.then
    // @ts-expect-error a manually opened task has no refresh
    safe?.refresh
  `)
  const check = spawnSync(process.execPath,
    [compiler, '--strict', '--noUncheckedIndexedAccess', '--exactOptionalPropertyTypes', '--noEmit',
      '--target', 'ES2023', '--module', 'NodeNext', 'consumer.mts'],
    { cwd: dir, encoding: 'utf8', timeout: 30000 })
  assert.equal(check.status, 0, check.stdout + check.stderr)
})

for (const guide of ['flows.md', 'flows.ko.md']) {
  test(guide + ' only clears the confirmed draft version', async (t) => {
    const source = block(new URL('../../../docs/framework/' + guide, import.meta.url), 'js', 'publishDraft')
    const { publishDraft } = await import('data:text/javascript,' + encodeURIComponent(source))
    const { app, finish } = await start(t)
    const { desk } = app.flows
    const lifetime = new AbortController()
    const draft = { version: 1, body: 'draft', sku: 'one', clear() { this.body = '' } }
    for (const edit of [true, false]) {
      const saved = publishDraft(app, desk.getSnapshot().actions.submit, draft, lifetime.signal)
      finish('desk', ...unknown())
      await turn()
      assert.ok(draft.body)
      if (edit) {
        draft.version++
        draft.body = 'new draft'
      }
      const check = desk.getSnapshot().recovery()
      finish('desk', ready())
      await check
      await saved
      assert.equal(draft.body, edit ? 'new draft' : '')
    }
  })
}

test('detached screen loses only its own callable actions before any teardown observer', async t => {
  const { app, calls, finish } = await start(t)
  const { desk } = app.flows
  const a = desk.attach()
  const b = desk.attach()
  const original = desk.getSnapshot()
  const issued = a.getSnapshot()
  const peer = b.getSnapshot()
  assert.equal(a.getServerSnapshot(), issued)
  assert.equal(issued.rows, original.rows)
  assert.equal(issued.refresh, issued.actions.pull)
  assert.equal(issued.actions.submit.action, 'items.submit')
  assert.equal(issued.actions.submit.access, 'write')
  assert.notEqual(issued.actions.submit, peer.actions.submit)
  let attempted, stopped = 0
  a.watch(frame => {
    if (frame) return
    assert.equal(a.getSnapshot(), undefined)
    assert.equal(a.getServerSnapshot(), undefined)
    attempted = issued.actions.submit()
    stopped++
  })
  a.detach()
  a.detach()
  await assert.rejects(attempted, { code: 'STALE_VIEW' })
  await assert.rejects(issued.refresh(), { code: 'STALE_VIEW' })
  assert.equal(stopped, 1)
  assert.equal(desk.getSnapshot(), original)
  assert.equal(b.getSnapshot(), peer)
  assert.equal(calls.length, 0)
  const receipt = peer.actions.submit()
  b.detach()
  assert.equal(calls.length, 1, 'an admitted write survives detachment')
  finish('desk', ready())
  assert(await app.confirmed(await receipt))
  assert.ok(desk.attach().getSnapshot().actions.submit)
})

test('detachment in form extraction refuses a write before the engine admits it', async t => {
  const { app, calls } = await start(t)
  const screen = app.flows.desk.attach()
  const form = new FormData()
  form.entries = function * () {
    screen.detach()
    yield ['note', 'example']
  }
  await assert.rejects(screen.getSnapshot().actions.submit(form), { code: 'STALE_VIEW' })
  assert.equal(calls.length, 0)
  assert.ok(app.flows.desk.getSnapshot().actions.submit)
})

test('detach clears deferred and queued values and never revives through another viewer', async t => {
  const { app, calls, show } = await start(t)
  const screen = app.flows.desk.attach()
  const changes = screen.changes()
  const first = changes.next()
  const delayed = []
  let done
  screen.watchLatest(() => new Promise(resolve => { done = resolve }), value => delayed.push(value))
  let notified = 0
  screen.subscribe(() => { notified++ })
  screen.detach()
  done('late')
  await turn()
  assert.equal((await first).value, undefined)
  assert.equal((await changes.next()).done, true)
  assert.deepEqual(delayed, [undefined, undefined])
  assert.equal(notified, 1)
  const after = []
  screen.watch(view => after.push(view))
  show('desk', ready())
  assert.deepEqual(after, [undefined])
  assert.equal(notified, 1)
  assert.equal(calls.length, 0)
  const other = app.flows.desk.attach()
  const signOut = other.getSnapshot().actions.submit
  await app.close()
  await assert.rejects(signOut(), { code: 'CLOSED' })
  assert.equal(other.getSnapshot(), undefined)
  assert.equal(app.flows.desk.attach().getSnapshot(), undefined)
})
