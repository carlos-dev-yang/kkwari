// Use the Rust compiler's validated catalogue. The renderer never receives
// the catalogue, grants, raw output, command request or service reply schema.
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { root } from '../../node/paths.mjs'
import { sessions } from '../../client/registration.mjs'
import { checkPanel, extraFor, moduleIds, opening, roomSlots, sessionFor, tasks } from './registration.mjs'
import { member, parameters, project, quote } from './projection.mjs'
export { project }
import { contracts, failure } from '../compile.mjs'

// Public entry points implemented in client/query.mjs. Never infer a
// callable API from access: "read" or from the names of result fields.
export const queryNames = Object.freeze({ 'market.history': 'orderHistory' })
const destination = root + 'client/contracts.mts'
const contractPath = (id) => 'engine/features/' + id + '/contract.json'
const generators = ['scripts/client/types.mjs', 'scripts/client/projection.mjs', 'scripts/client/registration.mjs', 'client/registration.mjs']
  .map((file) => [file, readFileSync(root + file)])
export function taskContract(slot, catalog) {
  const { modules, commands } = catalog
  const id = tasks[slot]
  const mod = modules[id]
  const declared = commands.filter((c) => c.module === id)
  const list = declared.filter((c) => c.scopes.includes('review'))
  const { grant, action: open } = opening(id, catalog)
  const optional = extraFor(slot, catalog)
  const required = ['public', grant]
  const isolated = new Set(declared.map((c) => c.query).filter(Boolean))
  function selectRoot(keep) {
    const columns = mod.view.columns.filter((c) => keep(c.path.split('.')[0]))
    return project({ ...mod, view: { ...mod.view, columns } }, required, optional)
  }
  const shared = selectRoot((root) => !isolated.has(root))
  if (Object.keys(shared.fields).some((key) => ['row', 'rows', 'view', 'query'].includes(key)))
    throw Error('Reserved Reader name in ' + slot)
  const queries = {}
  // Only the shop owner installs the port. A missing binding must break
  // generation instead of silently turning history into a shared action.
  if (slot === 'shop') {
    for (const [action, name] of Object.entries(queryNames)) {
      const command = list.find((c) => c.action === action)
      if (!command?.query || command.access !== 'read' || !required.includes(command.grant))
        throw Error('Invalid browser query: ' + action)
      const page = selectRoot((root) => root === command.query)
      if (page.repeated || !Object.keys(page.fields).length) throw Error('Invalid query result: ' + action)
      queries[name] = { input: parameters(command), fields: page.fields }
    }
  }
  const access = {}, inputs = {}
  for (const command of list) {
    const { action, access: kind, grant: needs, query } = command
    if (query || (action !== open && action === sessions[id]?.refresh) ||
        (needs && !required.includes(needs) && !optional.includes(needs))) continue
    if (!action.startsWith(id + '.') || !['read', 'write', 'local'].includes(kind))
      throw Error('Unknown browser action: ' + action)
    const key = action.slice(id.length + 1)
    access[key] = kind
    const args = parameters(command)
    if (args.length) inputs[key] = args
  }
  // Authoring tools need the very same ceiling to describe individual
  // columns. This is build-only. No grant map is shipped to a renderer.
  return { ...shared, access, inputs, queries, permitted: [...required, ...optional] }
}

function generate(catalog) {
  const screens = [], types = [], pages = []
  for (const id of moduleIds) sessionFor(id, catalog)
  for (const slot of Object.keys(tasks)) {
    const { fields, repeated, access, inputs, queries } = taskContract(slot, catalog)
    checkPanel(slot, fields)
    const names = Object.keys(fields)
    const methods = Object.keys(queries)
    screens.push(
      '  ' + slot + ': {',
      '    module: taskModules.' + slot + ', repeated: ' + repeated + ',',
      '    fields: ' + quote(names) + ',',
      '    access: ' + quote(access) + ',',
      ...(methods.length ? ['    queries: ' + quote(methods) + ','] : []),
      '  },',
    )
    types.push(
      '  ' + slot + ': {',
      '    row: {',
      ...Object.entries(fields).map(([key, entry]) => '      ' + member(key, entry)),
      '    }',
      '    inputs: {',
      ...Object.entries(inputs).map(([key, args]) => '      ' + key + ': { ' + args.join('; ') + ' }'),
      '    }',
      '  }',
    )
    if (!methods.length) continue
    pages.push('  ' + slot + ': {')
    for (const [key, { input, fields }] of Object.entries(queries)) {
      pages.push(
        '    ' + key + ': {',
        '      input: { ' + input.join('; ') + ' }',
        '      result: {',
        ...Object.entries(fields).map(([name, field]) => '        ' + member(name, field)),
        '      }',
        '    }',
      )
    }
    pages.push('  }')
  }
  return [
    '// Generated by npm run generate:types:client from Rust kkwari-catalog. Do not edit.',
    'export const taskModules = ' + quote(tasks) + ' as const',
    'export const roomSlots = ' + quote(roomSlots) + ' as const',
    'export type RoomSlot = (typeof roomSlots)[number]', '',
    // Object.fromEntries widens the keys and loses which owner belongs to each slot.
    'type Opener<K extends RoomSlot> = (signal: AbortSignal) => ReturnType<typeof import(\'./browser.mjs\').openTask<K>>',
    'export function roomOpeners(create: <K extends RoomSlot>(key: K) => Opener<K>): { [K in RoomSlot]: Opener<K> } {',
    '  return { ' + roomSlots.map((key) => key + ': create(' + quote(key) + ')').join(', ') + ' }',
    '}', '',
    'export const screens = {', ...screens, '} as const', '',
    'export type Shapes = {', ...types, '}', '',
    'export type Queries = {', ...pages, '}', '',
  ].join('\n')
}

function confirmGenerators() {
  for (const [file, generator] of generators) {
    try {
      if (readFileSync(root + file).equals(generator)) continue
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    failure('STALE_GENERATOR', { file, retry: 'npm run generate:types:client' })
  }
}

// Fast pre-build check for editors/CI with npm only. Also check the body, so
// hand edits cannot silently weaken the type assertions. Full checks rebuild
// and compare the entire file, including Rust's interpretation of the source.
function stamp(body, sources) {
  confirmGenerators()
  const hash = createHash('sha256').update(quote({ tasks, roomSlots, sessions }))
  for (const [, generator] of generators) hash.update(generator).update('\0')
  for (const id of moduleIds) {
    hash.update(sources ? sources[id] : readFileSync(root + contractPath(id))).update('\0')
  }
  return '// ' + hash.update(body).digest('hex') + '\n' + body
}

// The stamp always uses the bytes Rust parsed. A second disk read may veto
// publication, but must never certify an earlier projection as up to date.
function confirmSources(sources) {
  for (const id of moduleIds) {
    const file = contractPath(id)
    try {
      if (readFileSync(root + file).equals(Buffer.from(sources[id]))) continue
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    failure('CONTRACT_CHANGED', { file, retry: 'npm run generate:types:client' })
  }
  confirmGenerators()
}

function publish(next, sources) {
  const dir = mkdtempSync(root + 'client/.contracts-')
  const staged = dir + '/contracts.mts'
  try {
    writeFileSync(staged, next)
    confirmSources(sources)
    renameSync(staged, destination)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function compare(current, next) {
  if (next !== current) throw Error('Stale client/contracts.mts. Run npm run generate:types:client')
}

// A running TypeScript program may still hold the previous file after a
// successful replacement. Check the declaration it actually consumed.
export function verifyDeclarations(loaded) {
  const current = readFileSync(destination, 'utf8')
  if (loaded !== undefined) compare(current, loaded)
  compare(current, stamp(current.slice(current.indexOf('\n') + 1)))
}

// Compare against the Cargo build scripts that actually produced the
// Wasm. Full input, grant and wire schemas never enter the browser bundle.
export function verifyCompiledTypes(catalogs, packaged = moduleIds) {
  const seen = new Set()
  for (const catalog of catalogs) {
    const ids = Object.keys(catalog.modules)
    const id = ids[0]
    if (ids.length !== 1 || catalog.commands.some((c) => c.module !== id)) throw Error('MIXED_MODULE ' + ids)
    if (seen.has(id)) throw Error('DUPLICATE_MODULE ' + id)
    if (!packaged.includes(id)) throw Error('UNEXPECTED_MODULE ' + id)
    seen.add(id)
  }
  for (const id of [...moduleIds, ...packaged]) {
    if (!seen.has(id)) throw Error('MISSING_MODULE ' + id + ' in browser build')
  }
  const modules = Object.assign({}, ...catalogs.map((catalog) => catalog.modules))
  const commands = catalogs.flatMap((catalog) => catalog.commands)
  compare(readFileSync(destination, 'utf8'), stamp(generate({ modules, commands })))
}

export function verifyTypes(mode = '--check') {
  if (!['--write', '--check', '--rust'].includes(mode)) throw Error('Expected --write, --check or --rust')
  if (mode === '--check') return verifyDeclarations()
  const catalog = contracts(moduleIds, { sources: true })
  const next = stamp(generate(catalog), catalog.sources)
  if (mode === '--write') return publish(next, catalog.sources)
  confirmSources(catalog.sources)
  compare(readFileSync(destination, 'utf8'), next)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    verifyTypes(process.argv[2])
  } catch (e) {
    if (!e.diagnostic) throw e
    console.error(JSON.stringify({ ok: false, error: e.diagnostic }))
    process.exitCode = 1
  }
}
