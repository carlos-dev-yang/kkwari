// Author-side expectations. Authoring never starts the web backend or
// evaluates the candidate UI, even when the candidate is invalid.
import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync, rmSync, mkdirSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { root } from '../node/paths.mjs'
import { compile, contracts } from '../scripts/compile.mjs'
import { checkSources, compose, describe } from '../scripts/client/author.mjs'

function run(ok, ...args) {
  const result = spawnSync(process.execPath, ['kkwari', 'ui', ...args], { cwd: root, encoding: 'utf8' })
  assert.equal(result.status, ok ? 0 : 1, result.stderr + result.stdout.slice(0, 250))
  assert.equal(result.stderr, '')
  const answer = JSON.parse(result.stdout)
  assert.equal(answer.ok, ok)
  return answer
}

test('a field is a local synchronous reader, including nested approved fields', () => {
  const total = run(true, 'shop', 'totalKrw')
  assert.equal(total.kind, 'reader')
  assert.equal(total.module, 'market')
  assert.equal(total.version, 7)
  assert.equal(total.fields.length, 1)
  assert.equal(total.fields[0].unit, 'KRW')
  assert.equal(total.fields[0].type.type, 'integer')
  assert.equal(total.fields[0].grant, 'customer')
  assert.match(total.example, /shop\.totalKrw\.watch\(/)
  assert.match(total.example, /shop\.totalKrw\.getSnapshot\(\)/)
  assert.ok(JSON.stringify(total).length < 1300)
  const nested = run(true, 'shop', 'products.canDecrease')
  assert.equal(nested.fields[0].type.type, 'boolean')
  assert.match(nested.example, /shop\.products/)
})

test('UI contexts distinguish local transitions, reloading, writing and isolated reads', () => {
  const retry = run(true, 'shop', 'market.status')
  assert.equal(retry.kind, 'mutate')
  assert.equal(retry.access, 'read')
  const review = run(true, 'shop', 'market.review')
  assert.equal(review.kind, 'mutate')
  assert.equal(review.access, 'local')
  assert.match(review.example, /shown\.mutate\.review/)
  const write = run(true, 'shop', 'market.adjust')
  assert.equal(write.kind, 'mutate')
  assert.equal(write.access, 'write')
  assert.deepEqual(write.input.properties.direction.enum, ['add', 'less', 'remove'])
  assert.doesNotMatch(JSON.stringify(write), /cartRevision|nextReference/)
  const history = run(true, 'shop', 'market.history')
  assert.equal(history.kind, 'query')
  assert.equal(history.access, 'read')
  assert.deepEqual(history.input.required, ['cursor'])
  assert.deepEqual(history.fields.map((f) => f.name).sort(),
    ['entries.amountKrw', 'entries.items', 'entries.orderNumber', 'entries.placedAt', 'entries.quantity',
      'entries.stage', 'nextCursor', 'remaining'])
  assert.match(history.example, /controller\.query\.orderHistory/)
  assert.doesNotMatch(JSON.stringify(history), /rangeId|storefront/)
})

test('declared slots only expose the names and actions a UI can actually bind', () => {
  const shop = run(true, 'shop')
  assert.ok(shop.fields.includes('totalKrw'))
  assert.ok(shop.mutate.includes('market.adjust'))
  assert.deepEqual(shop.query, ['market.history'])
  assert.doesNotMatch(JSON.stringify(shop.fields), /entries|nextReference/)
  for (const [slot, member] of [['shop', 'nextReference'], ['shop', 'entries'], ['shop', 'ttoalKrw'],
    ['wall', 'gallery.cast'], ['live', 'pulse.tick'], ['vote', 'gallery.timer']]) {
    const { error } = run(false, slot, member)
    assert.equal(error.code, 'UNKNOWN_MEMBER')
    assert.equal(error.retry, './kkwari ui ' + slot)
  }
  assert.equal(run(false, '__proto__').error.code, 'UNKNOWN_SLOT')
})

test('independent UI type check points to the first error without executing the candidate', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'kkwari author '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'panel.mjs')
  const code = [
    "import { startKkwari, readers } from './kkwari.js'",
    "const owner = await startKkwari('shop')",
    'const {shop} = readers(owner.controller)',
    'const value = shop.totalKrw.getSnapshot()',
    'throw new Error("never evaluate me")',
  ].join('\n')
  writeFileSync(file, code.replace('totalKrw', 'ttoalKrw'))
  const { error } = run(false, '--check', file)
  assert.equal(error.line, 4)
  assert.equal(error.file, file)
  assert.match(error.code, /^TS\d+$/)
  assert.match(error.detail, /totalKrw/)
  writeFileSync(file, code)
  assert.equal(run(true, '--check', file).errors, 0)
  assert.equal(run(true, '--check', 'examples/client-kit/order.mjs').errors, 0)
  assert.equal(run(true, '--check', 'tests/client/author-panel.mjs').errors, 0)
})

test('focused Reader, capability and query examples are standalone SDK consumers', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'kkwari examples '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const files = []
  for (const [slot, key] of [
    ['shop', 'totalKrw'], ['shop', 'products.canDecrease'], ['shop', 'market.adjust'],
    ['shop', 'market.review'], ['shop', 'market.history'], ['wall', 'works'],
  ]) {
    const answer = run(true, slot, key)
    assert.match(answer.example, /from '.\/kkwari\.js'/)
    assert.doesNotMatch(answer.example, /fetch\(|WebSocket|Worker\(|cartRevision/)
    if (answer.kind === 'mutate') {
      assert.match(answer.example, /button\.disabled = !run/)
      assert.match(answer.example, /detach\(\)/)
      assert.match(answer.example, /submitted\(run\(/)
    }
    const file = join(dir, slot + '-' + key + '.mjs')
    writeFileSync(file, answer.example)
    files.push(file)
  }
  assert.equal((await checkSources(files)).errors, 0)
  assert.equal(run(false, 'wall', 'choice').error.code, 'UNKNOWN_MEMBER')
  assert.equal(run(false, 'shop', 'products.unitKrw.internal').error.code, 'UNKNOWN_MEMBER')
})

test('composing SDK features reuses a room and gives optional cells and cleanup explicit semantics', () => {
  const store = run(true, 'shop')
  assert.match(store.usage, /--compose/)
  const combined = run(true, '--compose', 'shop.totalKrw', 'live.revenueKrw', 'shop.market.review', 'shop.market.history')
  assert.equal(combined.screen, 'room')
  assert.match(combined.example, /startKkwari\('room'/)
  assert.equal(combined.example.match(/startKkwari\(/g)?.length, 1)
  assert.deepEqual(combined.exports, ['shop_totalKrw', 'live_revenueKrw', 'shop_market_review', 'shop_market_history'])
  assert.equal(run(false, '--compose', '--check', 'invalid.mjs').error.code, 'INVALID_ARGUMENT')
  assert.equal(run(false, '--compose').error.code, 'INVALID_ARGUMENT')
  assert.equal(run(false, '--compose', '--compose', 'shop.totalKrw').error.code, 'INVALID_ARGUMENT')
  const choice = run(true, 'shared', 'choice')
  assert.equal(choice.fields[0].optional, true)
  assert.match(choice.example, /detach\(\)/)
  const page = run(true, 'shop', 'market.history')
  assert.match(page.example, /\.abort\(\)/)
  assert.match(page.example, /if \(!signal\.aborted\) draw\(page\)/)
  assert.deepEqual(page.fields.filter((f) => f.optional).map((f) => f.name), ['nextCursor'])
  assert.ok(page.fields.filter((f) => f.name.startsWith('entries.')).every((f) => f.list))
  assert.match(page.combine, /--compose shop\.market\.history/)
  assert.equal(page.part, undefined)
})

test('blank selections, duplicate inputs and two unconditional document launches are diagnosed', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'kkwari duplicate '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'multiple.mjs')
  const source = [
    "import { startKkwari as open } from './kkwari.js'",
    "const shop = await open('shop')",
    "const chart = await open('live')",
  ].join('\n')
  writeFileSync(file, source)
  const { error } = run(false, '--check', file)
  assert.equal(error.code, 'DUPLICATE_OWNER')
  assert.equal(error.line, 3)
  assert.match(error.detail, /room/)
  // A compatibility import must not create a second owner or a second type universe.
  writeFileSync(file, "import { startRelay } from './relay.js'\nawait startRelay('shop')")
  assert.equal(run(true, '--check', file).errors, 0)
  writeFileSync(file, "import { startRelay } from './relay.js'\n" +
    "import { startKkwari } from './kkwari.js'\nawait startKkwari('shop')\nawait startRelay('live')")
  assert.equal(run(false, '--check', file).error.code, 'DUPLICATE_OWNER')
  // Simply concatenating two standalone snippets also clashes on imports.
  writeFileSync(file, source + '\n' + source)
  const duplicate = run(false, '--check', file).error
  assert.equal(duplicate.code, 'TS2300')
  assert.match(duplicate.retry, /--compose/)
  assert.equal(run(false, 'shop', '').error.code, 'UNKNOWN_MEMBER')
  assert.equal(run(false, '--check', file, '--check', file).error.code, 'INVALID_ARGUMENT')
  assert.equal(run(false, '--check', dir).error.code, 'INVALID_SOURCE')
  assert.equal(run(false, '--check', file, 'extra').error.code, 'INVALID_ARGUMENT')
  writeFileSync(file, "import { startKkwari } from './kkwari.js'\nexport const app = await startKkwari('room')")
  const consumer = join(dir, 'panel.mjs')
  writeFileSync(consumer, "import { app } from './multiple.mjs'\nexport const query = app.controller.query")
  assert.equal(run(true, '--check', consumer).errors, 0)
  writeFileSync(consumer, "import './multiple.mjs'\nimport * as api from './kkwari.js'\nawait api.startKkwari('shop')")
  assert.equal(run(false, '--check', consumer).error.code, 'DUPLICATE_OWNER')
  mkdirSync(join(dir, 'parts'))
  writeFileSync(join(dir, 'parts/owner.mjs'),
    "import { startKkwari } from '../kkwari.js'\nexport const app = await startKkwari('room')")
  writeFileSync(consumer, "import './parts/owner.mjs'\nimport { startKkwari } from './kkwari.js'\nawait startKkwari('live')")
  await assert.rejects(checkSources([consumer]), (e) => e.diagnostic?.code === 'DUPLICATE_OWNER')
  const types = join(dir, 'types-only.mts')
  writeFileSync(types, "import { type app } from './parts/owner.mjs'\nimport { startKkwari } from './kkwari.js'\n" +
    "export const owner: typeof app = await startKkwari('room')")
  for (const code of [
    "await Promise.all([open('shop'), open('live')])",
    "try { await open('shop'); await open('live') } catch {}",
  ]) {
    writeFileSync(file, "import { startKkwari as open } from './kkwari.js'\n" + code)
    await assert.rejects(checkSources([file]), (e) => e.diagnostic?.code === 'DUPLICATE_OWNER')
  }
  writeFileSync(file, "import { startKkwari } from './kkwari.js'\n" +
    "if (location.search) await startKkwari('shop'); else await startKkwari('live')")
  assert.equal((await checkSources([file, types])).errors, 0)
})

// These page roles and the independent views.json cases are the oracle.
// Derive nested cells and input names from the source contract, never from
// the generated examples, an earlier dist tree or the generated .mts file.
const bindings = {
  shop: ['market', 'customer'], live: ['pulse', 'observer'], feed: ['social', 'member'],
  vote: ['gallery', 'audience', 'voter'], shared: ['gallery', 'audience', 'voter'],
  wall: ['gallery', 'audience'], host: ['gallery', 'audience', 'curator'],
}
const rooms = ['shop', 'live', 'feed']
const sorted = (list) => [...list].sort()

function checkColumn(spec, column, field, required) {
  const [root, top, leaf] = column.path.replace('[]', '').split('.')
  const row = spec.types[spec.output[root]]
  const record = leaf ? spec.types[row[top].items] : row
  const key = leaf ?? top
  const value = record[key] ?? record[key + '?']
  assert.ok(value, column.path)
  const optional = Object.hasOwn(record, key + '?') || !['public', required].includes(column.grant)
  const type = Array.isArray(value) ? 'integer' : value === 'bool' ? 'boolean' : 'string'
  assert.deepEqual([field.name, field.label, field.unit, field.grant, field.list, field.optional, field.type.type],
    [leaf ? top + '.' + leaf : top, column.ko, column.unit, column.grant, !!leaf, optional, type], column.path)
  if (Array.isArray(value)) assert.deepEqual([field.type.minimum, field.type.maximum], value, column.path)
  assert.deepEqual(field.type.enum, spec.enums?.[value], column.path)
}

test('all standalone examples and every permitted combination use the compiled SDK', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'kkwari all examples '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  compile()
  const { manifest } = await import('../node/cores.mjs')
  // Small authoring calls must see exactly the contracts also present in
  // the executable, without depending on unrelated native task handlers.
  const ids = ['gallery', 'market', 'pulse', 'social']
  const subset = contracts(ids)
  assert.deepEqual(Object.keys(subset.modules).sort(), ids)
  for (const id of ids) assert.deepEqual(subset.modules[id], manifest.modules[id], id)
  assert.deepEqual(subset.commands, manifest.commands.filter((c) => ids.includes(c.module)))
  assert.deepEqual(Object.keys(contracts(['pulse', 'market', 'pulse']).modules), ['market', 'pulse'])
  const files = []
  function save(name, source) {
    const file = join(dir, name + '.mjs')
    assert.equal(source.match(/startKkwari\(/g)?.length, 1, name)
    assert.match(source, /terminal/)
    assert.doesNotMatch(source, /fetch\(|WebSocket|Worker\(|cartRevision|nextReference|rangeId|AbortSignal\.any|Promise\.withResolvers/)
    writeFileSync(file, source)
    files.push(file)
  }
  const room = []
  let count = 0
  const members = new Map()
  for (const [slot, [id, ...roles]] of Object.entries(bindings)) {
    const load = (file) => JSON.parse(readFileSync(join(root, 'engine/features', id, file)))
    const spec = load('contract.json')
    const page = await describe(slot, undefined, manifest)
    const grants = (key) => key === 'public' || roles.includes(key)
    const cases = load('views.json').filter((v) => v.scope === 'review' &&
      v.grants.join() === roles.join() && v.fields.length && !v.fields.includes('entries'))
    assert.ok(cases.length, slot)
    assert.deepEqual(sorted(page.fields), sorted(cases[0].fields), slot)
    assert.equal(page.module, id)
    const commands = spec.commands.filter((c) => grants(c.grant) && c.scopes.includes('review') &&
      c.action !== 'pulse.tick')
    for (const kind of ['query', 'mutate']) {
      const expected = commands.filter((c) => !!c.query === (kind === 'query')).map((c) => c.action)
      assert.deepEqual(sorted(page[kind]), sorted(expected), slot + ' ' + kind)
    }
    const keys = new Set(page.fields)
    const isolated = new Set(spec.commands.map((c) => c.query).filter(Boolean))
    const visible = spec.view.columns.filter((column) => grants(column.grant))
    for (const column of visible) {
      if (isolated.has(column.path.split('.')[0])) continue
      const key = column.path.split('.').slice(1).join('.').replace('[]', '')
      keys.add(key)
      const result = await describe(slot, key, manifest)
      assert.equal(result.kind, 'reader')
      assert.equal(result.fields.length, 1)
      checkColumn(spec, column, result.fields[0], roles[0])
    }
    for (const command of commands) {
      const info = await describe(slot, command.action, manifest)
      assert.equal(info.kind, command.query ? 'query' : 'mutate')
      assert.deepEqual([info.action, info.grant, info.access], [command.action, command.grant, command.access])
      assert.deepEqual(sorted(info.input.required), sorted(Object.keys(command.input)))
      assert.equal(info.input.additionalProperties, false)
      if (command.query) {
        const fields = visible.filter((c) => c.path.startsWith(command.query + '.'))
        assert.equal(info.fields.length, fields.length)
        fields.forEach((column, index) => checkColumn(spec, column, info.fields[index], roles[0]))
      }
      keys.add(command.action)
    }
    members.set(slot, keys)
    const parts = []
    for (const key of keys) {
      const { example, combine } = await describe(slot, key, manifest)
      save(slot + '-' + key, example)
      const member = slot + '.' + key
      assert.equal(combine, './kkwari ui --compose ' + member)
      parts.push(member)
      count++
    }
    const combined = await compose(parts, manifest)
    assert.equal(combined.screen, slot)
    assert.deepEqual(combined.exports, parts.map((name) => name.replaceAll('.', '_')))
    save('combined-' + slot, combined.example)
    if (rooms.includes(slot)) room.push(...parts)
  }
  save('combined-room', (await compose(room, manifest)).example)
  const guide = readFileSync(join(root, 'docs/client/authoring.ko.md'), 'utf8')
  const recipe = [...guide.matchAll(/^\.\/kkwari ui --compose (.+)$/gm)].at(-1)[1].split(' ')
  const sample = guide.match(/`{3}js\n([\s\S]+?)`{3}/)[1]
  save('documented-example', (await compose(recipe, manifest)).example + '\n' + sample)
  for (const [code, ...names] of [
    ['INCOMPATIBLE_SLOTS', 'shop.totalKrw', 'wall.works'],
    ['INCOMPATIBLE_SLOTS', 'vote.choice', 'host.works'],
    ['DUPLICATE_MEMBER', 'shop.totalKrw', 'shop.totalKrw'],
    ['UNKNOWN_SLOT', '__proto__.totalKrw'],
    ['UNKNOWN_MEMBER', 'shop.totalKrw', 'live.market.history'],
    ['UNKNOWN_MEMBER', 'wall.gallery.cast'],
    ['UNKNOWN_MEMBER', 'live.pulse.tick'],
    ['UNKNOWN_MEMBER', 'shop.products.sku.hidden'],
    ['INVALID_ARGUMENT', 'shop'],
    ['INVALID_ARGUMENT', 'shop.'],
  ]) await assert.rejects(compose(names, manifest), (e) => e.diagnostic?.code === code, names.join(' '))
  // SDK callers must retain the original input constraints when wrapping
  // generated code, including extra keys on variables or a union branch.
  const strict = [
    (await compose(['shop.market.history', 'shop.market.adjust', 'live.revenueKrw'], manifest)).example,
    'const visible = shop_market_history.attach(page => {',
    '  page?.entries[0]?.amountKrw.toFixed()',
    '  page?.nextCursor?.toUpperCase()',
    '  // @ts-expect-error a cursor used for transport is not published',
    '  page?.cursor',
    '  // @ts-expect-error the view is immutable',
    '  page?.entries.push()',
    '}, () => {})',
    'await visible.show()',
    "await visible.show({ cursor: 'page' })",
    'visible.detach()',
    "const hidden = { cursor: 'page', rangeId: 'private' }",
    'const maybe = Math.random() ? hidden : { cursor: "public" }',
    '// @ts-expect-error no extra range identifier on a variable',
    'await shop_market_history.load(life.signal, hidden)',
    '// @ts-expect-error even one invalid branch must fail',
    'await visible.show(maybe)',
    '// @ts-expect-error omitted input opens page one, explicit input needs a cursor',
    'await visible.show({})',
    "const button = document.createElement('button')",
    "shop_market_adjust.attach(button, { sku: 'blue', direction: 'add' }, () => {})()",
    '/** @type {{ sku: string, direction: "add", cartRevision: number }} */',
    "const item = { sku: 'blue', direction: 'add', cartRevision: 2 }",
    '// @ts-expect-error UI code must not set the revision',
    'shop_market_adjust.attach(button, item, () => {})',
    '// @ts-expect-error invalid direction',
    "shop_market_adjust.attach(button, { sku: 'blue', direction: 'increase' }, () => {})",
    '// @ts-expect-error a query cannot be a shared mutation',
    'shop.view.getSnapshot()?.mutate.history',
    '// @ts-expect-error the chart cannot query orders',
    'live.query.orderHistory()',
  ]
  const consumer = join(dir, 'consumer-inputs.mjs')
  writeFileSync(consumer, strict.join('\n'))
  files.push(consumer)
  const candidates = new Set([...members.values()].flatMap((set) => [...set]))
  for (const key of ['rangeId', 'cursor', 'entries', 'entries.stage', 'nextCursor', 'nextReference',
    'products.unitKrw.internal', 'pulse.tick', '__proto__', 'constructor', '']) candidates.add(key)
  let denied = 0
  for (const [slot, allowed] of members) for (const key of candidates) {
    if (allowed.has(key)) continue
    await assert.rejects(describe(slot, key, manifest), (e) => e.diagnostic?.code === 'UNKNOWN_MEMBER', slot + '.' + key)
    denied++
  }
  const start = performance.now()
  await checkSources(files).catch((e) => assert.fail(JSON.stringify(e.diagnostic ?? e.message)))
  t.diagnostic(JSON.stringify({ members: count, entries: files.length, denied,
    checkMs: Math.round(performance.now() - start) }))
})
