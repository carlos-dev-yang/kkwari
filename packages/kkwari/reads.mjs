// Compile application-owned routes before loading any fixtures. The catalogue
// and the strict interpretation of the original bytes both come from Rust.
import { validate } from '../../node/guard.mjs'
import { failure } from '../../scripts/features.mjs'
import { permitted, provision } from './host.mjs'

const file = 'engine/reads.json'
const reject = (code, path, expected) => failure(code, { file, path, expected })
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const identifier = (value) => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value)
const field = (path, key) => path + '.' + (identifier(key) ? key : '<field>')

function exact(value, path, keys) {
  if (!record(value)) reject('INVALID_TYPE', path, 'object')
  for (const key of keys)
    if (!Object.hasOwn(value, key)) reject('MISSING_FIELD', field(path, key), 'required mapping')
  for (const key of Object.keys(value))
    if (!keys.includes(key)) reject('UNKNOWN_FIELD', field(path, key), 'declared mapping')
}

function fixedPath(value) {
  if (typeof value !== 'string' || value.length > 256 || !value.startsWith('/')) return false
  // Keep a service's trailing slash. A redirect to add one is not allowed.
  const parts = value.slice(1).split('/')
  if (parts.at(-1) === '') parts.pop()
  return parts.length > 0 && parts.every((part) => /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/.test(part))
}

function parameters(query, schema, path) {
  // A read can send different fields from those in its caller input. Map
  // every possible request field once. Rust omits absent optional values.
  exact(query, path, Object.keys(schema.properties))
  const names = new Set()
  for (const [key, name] of Object.entries(query)) {
    const at = field(path, key)
    if (!['string', 'integer', 'boolean'].includes(schema.properties[key].type))
      reject('INVALID_TYPE', at, 'scalar request field')
    if (!identifier(name)) reject('INVALID_PARAMETER', at, 'ASCII query name with 1 to 64 characters')
    if (names.has(name)) reject('DUPLICATE_PARAMETER', at, 'unique query name')
    names.add(name)
  }
  return Object.entries(query)
}

function selectors(reply, schema, path) {
  exact(reply, path, Object.keys(schema.properties))
  const seen = []
  return Object.entries(reply).map(([key, source]) => {
    const at = field(path, key)
    const parts = typeof source === 'string' && source.length <= 256 ? source.split('.') : []
    if (source === '$' && Object.keys(reply).length === 1) return [key, []]
    if (!parts.length || parts.length > 32 || !parts.every(identifier))
      reject('INVALID_SELECTOR', at, 'dot-separated JSON object keys, or $ for a single field')
    // Never expand one server value into an unbounded number of copies.
    if (seen.some((other) => (source + '.').startsWith(other + '.') || (other + '.').startsWith(source + '.')))
      reject('DUPLICATE_SELECTOR', at, 'distinct, non-overlapping reply fields')
    seen.push(source)
    return [key, parts]
  })
}

export function readRoutes(bytes, catalog, host, focus) {
  if (bytes === undefined) return
  let map
  try {
    map = validate('json', bytes, 'native')
  } catch (error) {
    if (error.diagnostic) error.diagnostic.file = file
    throw error
  }
  exact(map, '$', ['version', 'routes'])
  if (map.version !== 1) reject('INVALID_READS', '$.version', '1')
  if (!Array.isArray(map.routes) || !map.routes.length)
    reject('INVALID_READS', '$.routes', 'nonempty array of public reads')
  const reads = Object.create(null)
  for (const [index, route] of map.routes.entries()) {
    const at = '$.routes[' + index + ']'
    // Ignore siblings, but catch a misspelled owner of the selected action.
    if (focus && record(route) && identifier(route.module) && route.module !== focus &&
        !catalog.commands.some((command) => command.action === route.action)) continue
    exact(route, at, ['module', 'action', 'path', 'query', 'reply'])
    const { module, action, path, query, reply } = route
    if (typeof module !== 'string' || !Object.hasOwn(catalog.modules, module))
      reject('UNKNOWN_MODULE', at + '.module', 'compiled module')
    if (provision(host, module)) reject('HOSTED_MODULE', at + '.module', 'module outside engine/host.json')
    const command = catalog.commands.find((cmd) => cmd.module === module && cmd.action === action)
    if (!command || !permitted(command) || command.access !== 'read' ||
        !command.requestSchema || !command.replySchema)
      reject('INVALID_READ', at + '.action', 'public read of this module with no grant')
    if (Object.hasOwn(reads, action)) reject('DUPLICATE_ACTION', at + '.action', 'one route per read')
    if (!fixedPath(path))
      reject('INVALID_READ_PATH', at + '.path', 'fixed same-origin path with ASCII segments, up to 256 characters')
    reads[action] = {
      module,
      path,
      query: parameters(query, command.requestSchema, at + '.query'),
      reply: selectors(reply, command.replySchema, at + '.reply'),
    }
  }
  return reads
}
