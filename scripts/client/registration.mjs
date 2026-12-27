// Build/authoring only. The application explicitly chooses its pages.
// Neither feature discovery nor extra Wasm packages create a route.
import { isDeepStrictEqual } from 'node:util'
import Ajv from 'ajv'
import { pages, room, sessions } from '../../client/registration.mjs'
import { moduleId } from '../compile.mjs'

const validator = new Ajv({ strict: true, ownProperties: true })
// Slot names become bindings in the standalone JS examples.
const reserved = new Set((
  'room view app life readers then constructor document undefined read load attach output detach button input submitted ' +
  'arguments eval await break case catch class const continue debugger default delete do else enum export extends ' +
  'false finally for function if implements import in instanceof interface let new null package private protected ' +
  'public return static super switch this throw true try typeof var void while with yield'
).split(' '))
// Go serves health directly and owns the resource and publication prefixes.
const paths = new Set(['health', 'assets', 'engine', 'media', 'v1', 'products'])

function reject(code, location, expected) {
  const file = 'client/registration.mjs'
  const detail = location + ' — ' + expected
  throw Object.assign(Error(code + ' ' + file + ' ' + detail), { diagnostic: { code, file, detail } })
}

function checkPage(slot, page, keys) {
  if (!page || typeof page !== 'object' || Array.isArray(page))
    reject('INVALID_PAGE', slot, 'provide a page object')
  const { title, load } = page
  for (const key of Object.keys(page))
    if (!keys.includes(key)) reject('UNKNOWN_SETTING', slot + '.' + key, 'choose ' + keys.join(', '))
  if (typeof title !== 'string' || !title.trim() || !title.isWellFormed() || title.includes('\0') ||
      typeof load !== 'function')
    reject('INVALID_PAGE', slot, 'provide a title and a lazy page import')
}

export function register(entries, members, settings) {
  if (!Array.isArray(entries)) reject('INVALID_PAGE', 'pages', 'provide a list of pages')
  const slots = new Map()
  for (const [index, page] of entries.entries()) {
    checkPage(page?.slot ?? 'pages[' + index + ']', page, ['slot', 'module', 'title', 'load'])
    const { slot, module } = page
    if (typeof slot !== 'string' || !/^[a-z][a-z0-9]{0,31}$/.test(slot) || reserved.has(slot))
      reject('INVALID_SLOT', slot, 'choose a distinct screen name matching [a-z][a-z0-9]{0,31}')
    if (paths.has(slot)) reject('INVALID_SLOT', slot, '/' + slot + ' belongs to the server')
    if (slots.has(slot)) reject('DUPLICATE_SLOT', slot, 'one module per slot')
    try {
      moduleId(typeof module === 'string' ? module : '')
    } catch (e) {
      if (e.diagnostic?.code !== 'INVALID_MODULE') throw e
      reject('INVALID_MODULE', slot + ' -> ' + module, 'use the id from engine/features/<id>')
    }
    slots.set(slot, module)
  }
  const ids = [...new Set(slots.values())]
  if (!settings || typeof settings !== 'object' || Array.isArray(settings))
    reject('INVALID_SESSION', 'sessions', 'provide session options by module')
  for (const [id, values] of Object.entries(settings)) {
    if (!ids.includes(id)) reject('UNKNOWN_SESSION', id, 'register a page for this module')
    if (!values || typeof values !== 'object' || Array.isArray(values))
      reject('INVALID_SESSION', id, 'provide session options as an object')
    const names = ['input', 'refresh', 'streamControls', 'stableBy']
    for (const key of Object.keys(values))
      if (!names.includes(key)) reject('UNKNOWN_SETTING', id + '.' + key, 'choose ' + names.join(', '))
    if ('streamControls' in values && !Array.isArray(values.streamControls))
      reject('INVALID_STREAM_CONTROL', id + '.streamControls', 'provide a list of read or local commands')
  }
  if (!Array.isArray(members)) reject('INVALID_ROOM_SLOTS', 'room.slots', 'provide a list of slot names')
  if (!members.length) reject('EMPTY_ROOM', 'room.slots', 'select at least one slot')
  const active = new Set()
  for (const slot of members) {
    const id = slots.get(slot)
    if (!id) reject('UNKNOWN_ROOM_SLOT', slot, 'choose one of ' + [...slots.keys()].join(', '))
    if (id === 'gallery') reject('INVALID_ROOM_SLOT', slot + ' -> ' + id, 'openGallery needs a standalone screen')
    if (active.has(id)) reject('DUPLICATE_ROOM_MODULE', slot + ' -> ' + id, 'one session per module')
    active.add(id)
  }
  const keys = new Set([...members, ...slots.keys()])
  return {
    tasks: Object.freeze(Object.fromEntries([...keys].map((slot) => [slot, slots.get(slot)]))),
    moduleIds: Object.freeze(ids),
    roomSlots: Object.freeze([...members]),
  }
}

checkPage('room', room, ['slots', 'title', 'load'])
export const { tasks, moduleIds, roomSlots } = register(pages, room.slots, sessions)

// A different module with the same number of slots can still break a
// panel. Check a required public cell consumed by each built-in panel,
// without depending on another slot-to-module list.
const roomColumns = { shop: 'products', live: 'revenueKrw', feed: 'posts' }
for (const slot of new Set([...roomSlots, ...Object.keys(roomColumns)]))
  if (!roomSlots.includes(slot) || !Object.hasOwn(roomColumns, slot))
    reject('INVALID_ROOM_PANEL', slot, 'check the selected slots against the built-in room panels')

export function checkPanel(slot, fields) {
  const key = roomColumns[slot]
  if (key && (!Object.hasOwn(fields, key) || fields[key].optional))
    reject('INVALID_ROOM_PANEL', slot + ' -> ' + tasks[slot], 'expected the shared reader ' + slot + '.' + key)
}

export function opening(id, catalog) {
  const action = id + '.read'
  const read = catalog.commands.find((c) => c.module === id && c.action === action)
  if (!read?.grant || read.access !== 'read' || read.query || !read.scopes.includes('review') ||
      !catalog.modules[id]?.view.grants.includes(read.grant))
    reject('INVALID_OPEN', action, 'expected an initial review read with a declared grant')
  if (id === 'gallery' && read.grant !== 'audience')
    reject('INVALID_OPEN', action, 'gallery pages open with audience, never a voter or curator grant')
  return read
}

// The SDK and the Rust binding must impose the same ceiling. Another page
// for the same module starts with its read grant only. Go owns account roles.
const galleryRoles = { vote: ['voter'], shared: ['voter'], host: ['curator'], wall: [] }
export function extraFor(slot, catalog) {
  if (!Object.hasOwn(galleryRoles, slot)) return []
  const id = tasks[slot]
  const roles = galleryRoles[slot]
  if (id !== 'gallery' || !roles.every((grant) => catalog.modules[id]?.view.grants.includes(grant)))
    reject('INVALID_SLOT_GRANT', slot + ' -> ' + id, 'expected gallery with ' + (roles[0] ?? 'audience only'))
  return [...roles]
}

// A notification can arrive immediately after the first observation.
// A read available only on pause, failed input or recovery cannot serve it.
function refreshesSharedView(id, catalog, refresh) {
  const { edges, required } = catalog.modules[id]
  const queries = new Set()
  for (const cmd of catalog.commands) {
    if (cmd.module !== id) continue
    if (cmd.recover === refresh.action) return false
    if (cmd.query) queries.add(cmd.query)
  }
  const pending = new Set(edges.blank)
  for (const phase of pending) {
    // Stop at the first required result on a path. Later states might
    // require a separate user action (for example, pause).
    if (required[phase]?.length) {
      if (refresh.phases.includes(phase) && required[phase].some((root) => !queries.has(root))) return true
      continue
    }
    for (const next of edges[phase] ?? []) pending.add(next)
  }
  return false
}

// Rust owns both schemas. Validate the actual arguments the common session
// will send, including inputs that project to the same TypeScript primitive.
export function sessionFor(id, catalog) {
  const read = opening(id, catalog)
  const open = read.action
  const route = { open, refresh: open, ...sessions[id] }
  const find = (action) => catalog.commands.find((c) => c.module === id && c.action === action)
  const visible = (cmd) => cmd?.scopes.includes('review') && !cmd.query && cmd.grant === read.grant
  // Package-size probes can add libraries with no UI or session defaults.
  if (!moduleIds.includes(id)) return { readGrant: read.grant }
  if (!read.phases.includes('blank')) reject('INVALID_OPEN', open, 'expected a read from the blank phase')
  const input = route.input ?? {}
  if (!validator.validate(read.inputSchema, input)) {
    const { instancePath, params, message } = validator.errors[0]
    const key = params.missingProperty ?? params.additionalProperty ?? instancePath.slice(1)
    const schema = read.inputSchema.properties[key]
    const range = schema?.type === 'integer' ? ' (' + schema.minimum + '..' + schema.maximum + ')' : ''
    reject('INVALID_OPEN_INPUT', open + '.' + key + ' = ' + JSON.stringify(input[key]),
      message + range + ' in engine/features/' + id + '/contract.json')
  }
  const refresh = find(route.refresh)
  if (!visible(refresh) || refresh.access !== 'read' || refresh.inputSchema.required.length ||
      !refreshesSharedView(id, catalog, refresh))
    reject('INVALID_REFRESH', route.refresh,
      'choose a shared read after opening with the same grant and no required input or recovery role')
  for (const name of route.streamControls ?? []) {
    const cmd = find(name)
    if (!visible(cmd) || !['read', 'local'].includes(cmd.access))
      reject('INVALID_STREAM_CONTROL', name, 'choose a read or local command of ' + id)
  }
  if ('stableBy' in route) {
    const key = route.stableBy
    const commands = catalog.commands.filter((cmd) => cmd.module === id)
    const column = catalog.modules[id].view.columns.some(({ path, grant }) =>
      !path.includes('[]') && path.split('.').at(-1) === key && ['public', read.grant].includes(grant) &&
      !commands.some((cmd) => cmd.query === path.split('.')[0]))
    if (!column) reject('INVALID_STABILITY_FIELD', id + '.' + key, 'choose a visible shared column')
    // Stable controls reuse the exact Offer across observations. Only
    // gallery::follows and the Go write check guarantee this for turn.
    // Equal totals or round numbers alone say nothing about the next write.
    const writes = commands.filter((cmd) => cmd.access === 'write' && cmd.scopes.includes('review'))
    if (writes.length && (id !== 'gallery' || key !== 'turn' ||
        writes.some((cmd) => !cmd.requestSchema?.required?.includes(key))))
      reject('INVALID_STABILITY_FIELD', id + '.' + key,
        'omit stableBy for writes without a verified control version (gallery.turn)')
  }
  const extraGrants = {}
  for (const slot of Object.keys(galleryRoles)) {
    if (tasks[slot] !== id) continue
    const roles = extraFor(slot, catalog)
    if (roles.length) extraGrants[slot] = roles
  }
  // A mutation while packaging must not alter the expected input or controls.
  const binding = { readGrant: read.grant, session: structuredClone(route) }
  if (Object.keys(extraGrants).length) binding.extraGrants = extraGrants
  return binding
}

// Compare the actual payload about to enter the Worker, not just its types.
export function verifySession(binding, catalog) {
  const [id] = Object.keys(catalog.modules)
  const expected = sessionFor(id, catalog)
  if (binding.id !== id || binding.readGrant !== expected.readGrant ||
      !isDeepStrictEqual(binding.grants, catalog.modules[id].view.grants) ||
      !isDeepStrictEqual(binding.extraGrants, expected.extraGrants) ||
      !isDeepStrictEqual(binding.session, expected.session))
    throw Error('MISMATCHED_SESSION ' + id + ' — check scripts/client/wasm.mjs against client/registration.mjs')
}
