// The file is a ceiling on an authenticated session. Rust decides which
// actions and cells each actual session can see on each frame.
import { isDeepStrictEqual } from 'node:util'
import { validate } from '../../node/guard.mjs'
import { failure } from '../../scripts/features.mjs'

const file = 'engine/host.json'
const reject = (code, path, expected) => failure(code, { file, path, expected })
const record = (x) => x !== null && typeof x === 'object' && !Array.isArray(x)
const field = (path, key) => path + '.' + (/^[a-zA-Z0-9_-]{1,64}$/.test(key) ? key : '<field>')

function object(value, path, required, optional) {
  if (!record(value)) reject('INVALID_TYPE', path, 'object')
  for (const key of required)
    if (!Object.hasOwn(value, key)) reject('MISSING_FIELD', field(path, key), 'required setting')
  for (const key of Object.keys(value))
    if (!required.includes(key) && !optional.includes(key))
      reject('UNKNOWN_FIELD', field(path, key), 'declared host setting')
}

function decode(mode, bytes, path = '$') {
  try {
    return validate(mode, bytes, 'native')
  } catch (e) {
    if (e.diagnostic) e.diagnostic = { ...e.diagnostic, file, path: path + e.diagnostic.path.slice(1) }
    throw e
  }
}

export function provision(host, id) {
  if (host && Object.hasOwn(host.modules, id)) return host.modules[id]
}

// The action namespace is descriptive. Only the compiled module owns it.
export function permitted(command, route) {
  return (
    command.scopes.includes(route?.scope ?? 'public') &&
    (command.grant === undefined || route?.grants.includes(command.grant))
  )
}

// Queries have their own terminal result. An automatic opening read has
// already left blank when the controller reaches the page. Rust never
// transitions back to blank, so those query rows cannot be shared rows.
export function visibleColumns(catalog, id, route) {
  const mod = catalog.modules[id]
  const excluded = new Set()
  for (const c of catalog.commands) {
    if (c.module === id && c.query && route && (route.open || !permitted(c, route))) excluded.add(c.query)
  }
  if (route?.scope !== 'review') for (const key of Object.keys(mod.review.properties)) excluded.add(key)
  return mod.view.columns.filter(
    ({ path, grant }) =>
      (grant === 'public' || route?.grants.includes(grant)) && !excluded.has(path.split(/[.\[]/, 1)[0]),
  )
}

function sequence(catalog, id, route, opening) {
  // synchronize reads rows[0].sequence. A similarly named member of a
  // list, a different role or an isolated query cannot be its watermark.
  const mod = catalog.modules[id]
  const column = visibleColumns(catalog, id, route).find(
    ({ path, grant }) =>
      (grant === 'public' || grant === opening.grant) &&
      !path.includes('[]') &&
      path.split('.').at(-1) === 'sequence',
  )
  if (!column) return false
  const [root, ...keys] = column.path.split('.')
  let schema = mod.output.properties[root] ?? mod.review.properties[root]
  for (const key of keys) schema = schema?.properties?.[key]
  return schema?.type === 'integer'
}

function checkModule(catalog, id, route) {
  const at = field('$.modules', id)
  if (!Object.hasOwn(catalog.modules, id)) reject('UNKNOWN_MODULE', at, 'compiled module')
  object(route, at, ['scope', 'grants'], ['open', 'input', 'refresh', 'follow', 'via'])
  const { scope, grants, open, input, refresh, follow, via } = route
  const mod = catalog.modules[id]
  if (!['review', 'propose'].includes(scope)) reject('INVALID_SCOPE', at + '.scope', 'review or propose')
  if (!Array.isArray(grants)) reject('INVALID_TYPE', at + '.grants', 'array of declared grants')
  for (const [i, grant] of grants.entries()) {
    const path = at + '.grants[' + i + ']'
    if (!mod.view.grants.includes(grant)) reject('INVALID_GRANT', path, 'grant declared by this module')
    if (grants.indexOf(grant) !== i) reject('DUPLICATE_ITEM', path, 'unique grant')
  }
  const commands = catalog.commands.filter((c) => c.module === id && permitted(c, route))
  const isEntry = (c) => c.phases.includes('blank')
  const read = (action) =>
    commands.find(
      (c) =>
        c.action === action &&
        c.access === 'read' &&
        !c.query &&
        !commands.some((write) => write.recover === action),
    )
  if (open === undefined) {
    for (const key of ['input', 'follow', 'refresh', 'via'])
      if (Object.hasOwn(route, key)) reject('UNUSED_SETTING', at + '.' + key, 'requires an initial read')
    if (!commands.some(isEntry)) reject('NO_HOST_ENTRY', at, 'an allowed command in the blank phase')
    return
  }
  const opening = read(open)
  if (!opening || !isEntry(opening))
    reject('INVALID_OPEN', at + '.open', 'an allowed initial read of this module')
  // Validate user input, not the request arguments that Rust will generate.
  decode('command', JSON.stringify({ action: open, input }), at)
  if (follow !== undefined && !['ws', 'sse'].includes(follow))
    reject('INVALID_TRANSPORT', at + '.follow', 'ws or sse')
  if (via !== undefined && (via !== 'ws' || follow !== 'ws'))
    reject('INVALID_TRANSPORT', at + '.via', 'ws with follow set to ws')
  if (follow === undefined) {
    if (refresh !== undefined) reject('UNUSED_SETTING', at + '.refresh', 'requires follow')
    return
  }
  if (refresh === undefined) reject('MISSING_FIELD', at + '.refresh', 'refresh read for follow')
  const next = read(refresh)
  if (
    !next ||
    (next.grant && next.grant !== opening.grant) ||
    next.inputSchema.required.length ||
    !next.phases.some((p) => p !== 'blank')
  )
    reject(
      'INVALID_REFRESH',
      at + '.refresh',
      'an empty-input read available after opening with no extra grant',
    )
  if (!sequence(catalog, id, route, opening))
    reject('INVALID_SEQUENCE', at + '.follow', 'an integer sequence column visible with the opening grant')
}

export function readHost(bytes, catalog, focus) {
  if (bytes === undefined) return
  const host = decode('json', bytes)
  object(host, '$', ['version', 'session', 'effects', 'modules'], ['socket', 'events'])
  if (host.version !== 1) reject('INVALID_HOST', '$.version', '1')
  if (!record(host.modules) || !Object.keys(host.modules).length)
    reject('INVALID_HOST', '$.modules', 'one or more compiled modules')
  const path = (key) => {
    const value = host[key]
    if (
      typeof value !== 'string' ||
      value.length > 256 ||
      !/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+$/.test(value)
    )
      reject('INVALID_HOST_PATH', '$.' + key, 'same-origin path with ASCII segments, up to 256 characters')
  }
  path('session')
  path('effects')
  // A focused catalogue deliberately knows nothing about its siblings.
  const all = Object.entries(host.modules)
  const routes = focus ? all.filter(([id]) => id === focus) : all
  for (const [id, route] of routes) checkModule(catalog, id, route)
  for (const [key, transport] of [
    ['socket', 'ws'],
    ['events', 'sse'],
  ]) {
    if (routes.some(([, route]) => route.follow === transport)) {
      if (!Object.hasOwn(host, key)) reject('MISSING_FIELD', '$.' + key, 'path for ' + transport)
      path(key)
    } else if (routes.length === all.length && Object.hasOwn(host, key))
      reject('UNUSED_SETTING', '$.' + key, 'requires a ' + transport + ' subscription')
  }
  return focus ? { ...host, modules: Object.fromEntries(routes) } : host
}

// A later frame may offer a refresh only after a manual switch. Replay
// just the opening command in the offline controller, checking success,
// watermark and refresh together under the same grants.
async function demonstratesOpen(pool, id, route, rows) {
  const { load } = await import('../../node/scenarios.mjs')
  const { drive } = await import('../../node/views.mjs')
  let unavailable = false
  for (const row of rows) {
    if (route.follow && (!row.fields.includes('sequence') || !row.actions.includes(route.refresh))) continue
    const {
      initial,
      steps: [first],
    } = load(id + '/' + row.case)
    if (
      first.action !== route.open ||
      first.reject ||
      !isDeepStrictEqual(first.input ?? {}, route.input ?? {})
    )
      continue
    const opening = { scope: route.scope, initial, steps: [first] }
    const result = await drive(pool, id, opening, 'native', 'web', row.grants)
    const frame = result.views?.at(-1)
    if (!frame?.revision || frame.busy || frame.code) continue
    if (!route.follow) return true
    if (!Number.isSafeInteger(frame.rows[0]?.sequence)) continue
    if (frame.actions.some((c) => c.action === route.refresh && c.access === 'read')) return true
    unavailable = true
  }
  if (unavailable)
    reject(
      'INVALID_REFRESH',
      field('$.modules', id) + '.refresh',
      'a read offered immediately after ' + route.open,
    )
  return false
}

export async function requireHostExamples(host, examples) {
  const { engines } = await import('../../node/cores.mjs')
  const pool = engines()
  try {
    for (const [id, route] of Object.entries(host.modules)) {
      const rows = examples
        .filter(
          ({ module, row }) =>
            module === id &&
            row.scope === route.scope &&
            !row.readOnly &&
            row.grants.every((g) => route.grants.includes(g)),
        )
        .map(({ row }) => row)
      const missing = route.grants.filter((g) => !rows.some((row) => row.grants.includes(g)))
      const dir = 'engine/features/' + id + '/'
      if (!rows.length || missing.length)
        failure('MISSING_HOST_VIEW', {
          file: dir + 'views.json',
          path: '$',
          expected: { scope: route.scope, grants: missing },
          detail: 'Cover every configured grant in this scope without requiring a grant outside the ceiling.',
        })
      if (route.open && !(await demonstratesOpen(pool, id, route, rows)))
        failure('MISSING_HOST_EXAMPLE', {
          file: dir + 'views.json',
          path: '$',
          expected: route.open,
          detail: route.follow
            ? 'Assert sequence and ' + route.refresh + ' immediately after the configured opening read.'
            : 'Assert a successful first read with the configured opening input.',
        })
    }
  } finally {
    pool.close()
  }
}
