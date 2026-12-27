// Explicit application expectations. A valid contract alone cannot approve
// a new page, a different session or more grants for an existing screen.
import assert from 'node:assert/strict'
import test from 'node:test'
import { contracts } from '../../scripts/compile.mjs'
import { disposable } from '../../scripts/disposable.mjs'
import { register, sessionFor, verifySession } from '../../scripts/client/registration.mjs'
import { verifyCompiledTypes } from '../../scripts/client/types.mjs'
import { modules } from '../../scripts/client/wasm.mjs'
import { application, registryFor, slotsFor, tasks } from '../../client/engine.mjs'
import { pageFor } from '../../client/registration.mjs'
import { roomOpeners, screens } from '../../client/contracts.mts'
import { cases } from './expect.mjs'

const shipped = ['market', 'social', 'pulse', 'gallery']
const compiled = shipped.map((id) => contracts([id]))

test('the browser ships four modules for seven task slots and one room', () => {
  assert.deepEqual(modules, shipped)
  const slots = Object.keys(cases).filter((name) => name !== 'room')
  assert.deepEqual(Object.keys(tasks).sort(), slots.slice().sort())
  assert.deepEqual(Object.keys(screens).sort(), slots.slice().sort())
  for (const key of slots) {
    assert.deepEqual([tasks[key]], cases[key])
    assert.equal(screens[key].module, tasks[key])
  }
  for (const [page, expected] of Object.entries(cases)) {
    assert.deepEqual(slotsFor(page).map((slot) => tasks[slot]), expected)
    assert.equal(typeof pageFor(page).load, 'function')
    assert.ok(pageFor(page).title.trim())
  }
  assert.deepEqual(roomOpeners((key) => key), { shop: 'shop', live: 'live', feed: 'feed' })
  for (const key of ['constructor', '__proto__', 'market', 'stock1', null, ['shop']])
    assert.throws(() => slotsFor(key), { code: 'INVALID_INPUT' })
  assert.doesNotThrow(() => verifyCompiledTypes(compiled))
})

test('ambiguous page registrations must identify the bad slot or module', () => {
  const entry = (slot, module) => ({ slot, module, title: 'Example', load: () => {} })
  const sample = [entry('a', 'market'), entry('b', 'market'), entry('c', 'social')]
  assert.throws(() => register([...sample, entry('b', 'pulse')], ['a'], {}), /DUPLICATE_SLOT.*b/)
  assert.throws(() => register(sample, ['a', 'bad'], {}), /UNKNOWN_ROOM_SLOT.*bad/)
  assert.throws(() => register(sample, ['a', 'b'], {}), /DUPLICATE_ROOM_MODULE.*market/)
  assert.throws(() => register([...sample, entry('v', 'gallery')], ['a', 'v'], {}), /INVALID_ROOM_SLOT.*v.*gallery/)
  assert.throws(() => register(sample, 'a', {}), /INVALID_ROOM_SLOTS/)
  assert.throws(() => register(sample, ['a'], null), /INVALID_SESSION.*sessions/)
  assert.throws(() => register(sample, ['a'], { missing: {} }), /UNKNOWN_SESSION.*missing/)
  assert.throws(() => register(sample, ['a'], { market: { refres: 'market.read' } }), /UNKNOWN_SETTING.*market.refres/)
  for (const slot of [null, undefined, 'room', 'constructor', 'then', 'News', 'default', 'output'])
    assert.throws(() => register([entry(slot, 'market')], [slot], {}), /INVALID_SLOT/)
  assert.throws(() => register(sample, ['a'], { market: { streamControls: 'market.read' } }), /INVALID_STREAM_CONTROL/)
  assert.throws(() => register([entry('cart', 'Market')], ['cart'], {}), /INVALID_MODULE.*cart.*Market/)
  assert.deepEqual(register(sample, ['c', 'a'], {}).moduleIds, ['market', 'social'])
})

test('a misspelled route, ignored grant, invalid label or overlapping service URL stops registration', () => {
  const page = { slot: 'news', module: 'social', title: 'News', load() {} }
  const registerPage = (change) => register([{ ...page, ...change }], [change.slot ?? 'news'], {})
  for (const slot of ['health', 'assets', 'v1', 'engine', 'media', 'products', 'undefined'])
    assert.throws(() => registerPage({ slot }), /INVALID_SLOT/, slot)
  for (const option of ['route', 'grants', 'readGrant', 'input'])
    assert.throws(() => registerPage({ [option]: 'wall' }), new RegExp('UNKNOWN_SETTING.*news.' + option))
  for (const title of ['\u0000', '\ud800'])
    assert.throws(() => registerPage({ title }), /INVALID_PAGE.*news/)
  assert.throws(() => registerPage({ slot: null }), /INVALID_SLOT/)
  assert.throws(() => register([null], ['news'], {}), /INVALID_PAGE/)
})

test('a wrong package or missing session stops before acquiring a core or transport', async () => {
  const open = application({ identity: { actor: 'seoyun', permissions: { market: ['customer'] } } })
  const wrong = sessionFor('social', compiled[1])
  const commands = compiled[0].commands
  for (const binding of [{ id: 'social', ...wrong }, { id: 'market' }, { id: 'market', commands, ...wrong }])
    await assert.rejects(open({ key: 'shop', transport: 'ws', binding }), { code: 'INVALID_INPUT' })
})

test('additional packages never grant routes or participate in the Worker session', () => {
  const bundles = Object.fromEntries(shipped.map((id, index) => {
    const catalog = compiled[index]
    return [id, { binding: { id, commands: catalog.commands, ...sessionFor(id, catalog) } }]
  }))
  assert.deepEqual(registryFor({ ...bundles, stock1: {} }), bundles)
  assert.throws(() => registryFor({ ...bundles, pulse: bundles.market }), { code: 'INVALID_INPUT' })
  const market = structuredClone(bundles.market)
  market.binding.session.refresh = 'market.order'
  assert.throws(() => registryFor({ ...bundles, market }), { code: 'INVALID_INPUT' })
})

test('assembly rejects missing or duplicate Cargo results before merging command tables', () => {
  assert.throws(() => verifyCompiledTypes([...compiled, compiled[0]]), /DUPLICATE_MODULE.*market/)
  assert.throws(() => verifyCompiledTypes(compiled.slice(1)), /MISSING_MODULE.*market/)
})

test('shipping a divergent Worker binding must fail even with a valid Cargo result', () => {
  const session = { open: 'market.read', refresh: 'market.read' }
  const binding = { id: 'market', readGrant: 'customer', grants: ['customer'], session }
  assert.doesNotThrow(() => verifySession(binding, compiled[0]))
  for (const change of [{ id: 'social' }, { readGrant: 'member' }, { grants: ['customer', 'voter'] }, { session: undefined },
    { extraGrants: { shop: ['curator'] } },
    { session: { ...session, refresh: 'market.order' } }, { session: { ...session, input: { sku: 'blue' } } }])
    assert.throws(() => verifySession({ ...binding, ...change }, compiled[0]), /MISMATCHED_SESSION.*market/)
})

test('a page can narrow the account grant but cannot add a role to a different slot', () => {
  const gallery = sessionFor('gallery', compiled[3])
  assert.deepEqual(gallery.extraGrants, { vote: ['voter'], shared: ['voter'], host: ['curator'] })
  const binding = { id: 'gallery', grants: ['audience', 'voter', 'curator'], ...gallery }
  assert.doesNotThrow(() => verifySession(binding, compiled[3]))
  binding.extraGrants.wall = ['voter']
  assert.throws(() => verifySession(binding, compiled[3]), /MISMATCHED_SESSION.*gallery/)
  const changed = structuredClone(compiled[3])
  changed.commands.find((c) => c.action === 'gallery.read').grant = 'voter'
  changed.modules.gallery.view.columns.find((c) => c.path === 'poll.turn').grant = 'public'
  assert.throws(() => sessionFor('gallery', changed), /INVALID_OPEN.*gallery.read/)
})

test('mutating a packaged input cannot also change the registration it is checked against', () => {
  const binding = { id: 'pulse', grants: ['observer'], ...sessionFor('pulse', compiled[2]) }
  assert.doesNotThrow(() => verifySession(binding, compiled[2]))
  try {
    binding.session.input.minutes = 5
    assert.throws(() => verifySession(binding, compiled[2]), /MISMATCHED_SESSION.*pulse/)
  } finally {
    binding.session.input.minutes = 1
  }
})

test('the automatic refresh must be available to the same reader with no input', () => {
  for (const change of [null, { access: 'write' }, { scopes: ['public'] }, { phases: ['blank'] },
    { phases: ['pulsePaused'] }, { phases: ['pulseStale'] },
    { grant: 'other' }, { query: 'report' }, { inputSchema: { required: ['minutes'] } }]) {
    const copy = structuredClone(compiled)
    const pulse = copy.find((c) => c.modules.pulse)
    const tick = pulse.commands.find((c) => c.action === 'pulse.tick')
    assert.ok(tick)
    if (change) Object.assign(tick, change)
    else pulse.commands.splice(pulse.commands.indexOf(tick), 1)
    assert.throws(() => verifyCompiledTypes(copy), /INVALID_REFRESH.*pulse\.tick/)
  }
})

test('a numeric field type cannot prove the initial one-minute request is still valid', () => {
  const copy = structuredClone(compiled)
  const open = copy.find((c) => c.modules.pulse).commands.find((c) => c.action === 'pulse.read')
  open.inputSchema.properties.minutes.minimum = 2
  assert.throws(() => verifyCompiledTypes(copy), /INVALID_OPEN_INPUT.*pulse\.read.*minutes.*1.*2.*15/)
})

test('stream controls must be available and the stability field must remain visible', () => {
  const pulse = structuredClone(compiled[2])
  pulse.commands.find((c) => c.action === 'pulse.pause').access = 'write'
  assert.throws(() => sessionFor('pulse', pulse), /INVALID_STREAM_CONTROL.*pulse\.pause/)
  const gallery = structuredClone(compiled[3])
  gallery.modules.gallery.view.columns.find((c) => c.path === 'poll.turn').grant = 'curator'
  assert.throws(() => sessionFor('gallery', gallery), /INVALID_STABILITY_FIELD.*gallery.*turn/)
  const missing = structuredClone(compiled[3])
  const request = missing.commands.find((c) => c.action === 'gallery.timer').requestSchema
  request.required = request.required.filter((key) => key !== 'turn')
  assert.throws(() => sessionFor('gallery', missing), /INVALID_STABILITY_FIELD.*gallery.*turn/)
})

test('a standalone page gets its own SDK slot without joining the room or inheriting a voter role', (t) => {
  const lab = disposable()
  t.after(() => lab.close())
  const source = 'client/registration.mjs'
  const output = 'client/contracts.mts'
  const before = lab.read(output)
  const run = (...args) => lab.run(process.execPath, args)
  const ui = (...args) => JSON.parse(lab.run('./kkwari', ['ui', ...args]).stdout)
  const original = lab.read(source)
  lab.write(source, original + "\npages.find(p => p.slot === 'wall').module = 'market'\n")
  const role = ui('wall').error
  assert.equal(role?.code, 'INVALID_SLOT_GRANT')
  assert.match(role.detail, /wall.*market/)
  assert.equal(run('scripts/client/types.mjs', '--write').status, 1)
  assert.equal(lab.read(output), before)
  for (const [slot, id, field] of [['shop', 'market', 'totalKrw'], ['vote', 'gallery', 'round']]) {
    lab.write(source, original + "\nsessions." + id + " = {stableBy: '" + field + "'}\n")
    const result = ui(slot)
    assert.equal(result.error?.code, 'INVALID_STABILITY_FIELD')
    assert.ok(result.error.detail.includes(id + '.' + field))
    assert.equal(run('scripts/client/types.mjs', '--write').status, 1)
    assert.equal(lab.read(output), before)
  }
  for (const [change, slot] of [
    ["room.slots = ['shop', 'feed']", 'live'],
    ["pages.find(p => p.slot === 'feed').module = 'pulse'; pages.find(p => p.slot === 'live').module = 'social'", 'live'],
  ]) {
    lab.write(source, original + '\n' + change + '\n')
    const result = ui('--compose', 'shop.totalKrw', 'live.revenueKrw')
    assert.equal(result.error?.code, 'INVALID_ROOM_PANEL')
    assert.match(result.error.detail, new RegExp(slot))
    assert.equal(run('scripts/client/types.mjs', '--write').status, 1)
    assert.equal(lab.read(output), before)
  }
  for (const [target, code, action] of [
    ['shop', "sessions.market = { refresh: 'market.status' }", 'market.status'],
    ['live', "sessions.pulse.refresh = 'pulse.resume'", 'pulse.resume'],
  ]) {
    lab.write(source, original + '\n' + code + '\n')
    const result = ui(target)
    assert.equal(result.error?.code, 'INVALID_REFRESH', action)
    assert.ok(result.error.detail.includes(action))
    assert.equal(run('scripts/client/types.mjs', '--write').status, 1)
    assert.equal(lab.read(output), before)
  }
  lab.write(source, original + '\npages.push(pages[0])\n')
  const duplicate = ui('shop').error
  assert.equal(duplicate.code, 'DUPLICATE_SLOT')
  assert.equal(duplicate.file, source)
  assert.match(duplicate.detail, /shop/)
  lab.write(source, original + '\nsessions.pulse.input.minutes = 0\n')
  assert.equal(ui('shop').ok, true)
  assert.equal(ui('live').error.code, 'INVALID_OPEN_INPUT')
  assert.equal(run('scripts/client/types.mjs', '--write').status, 1)
  assert.equal(lab.read(output), before)
  lab.write(source, original + `
room.slots.reverse()
pages.push({ slot: 'news', module: 'social', title: 'News', load: () => import('./news.mjs') })
pages.push({ slot: 'board', module: 'gallery', title: 'Board', load: () => import('./board.mjs') })
`)
  assert.equal(run('scripts/client/types.mjs', '--check').status, 1)
  assert.equal(lab.read(output), before)
  const generated = run('scripts/client/types.mjs', '--write')
  assert.equal(generated.status, 0, generated.stderr)
  assert.equal(ui('--compose', 'shop.totalKrw', 'live.revenueKrw').screen, 'room')
  const assembly = run('--input-type=module', '-e', `
    import { contracts } from './scripts/compile.mjs'
    import { roomSlots, sessionFor } from './scripts/client/registration.mjs'
    const { extraGrants } = sessionFor('gallery', contracts(['gallery']))
    console.log(JSON.stringify({ roomSlots, extraGrants }))
  `)
  assert.equal(assembly.status, 0, assembly.stderr)
  assert.deepEqual(JSON.parse(assembly.stdout), {
    roomSlots: ['feed', 'live', 'shop'],
    extraGrants: { vote: ['voter'], shared: ['voter'], host: ['curator'] },
  })
  assert.equal(ui('news', 'posts').module, 'social')
  assert.equal(ui('board', 'choice').error.code, 'UNKNOWN_MEMBER')
  assert.equal(ui('board', 'gallery.cast').error.code, 'UNKNOWN_MEMBER')
  assert.equal(ui('--compose', 'news.posts', 'shop.totalKrw').error.code, 'INCOMPATIBLE_SLOTS')
  const file = 'tests/client/solo.mjs'
  const use = (screen) => `import { readers, startKkwari } from './kkwari.js'
const app = await startKkwari('${screen}')
readers(app.controller).news.posts.getSnapshot()`
  lab.write(file, use('news'))
  assert.equal(ui('--check', file).ok, true)
  lab.write(file, use('room'))
  assert.equal(ui('--check', file).error?.code, 'TS2339')
})
