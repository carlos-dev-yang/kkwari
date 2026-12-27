// A receiver validates the envelope and the structural view. Business fields,
// permissions and intent types are decided by Rust before publication.
import { viewProtocol } from '../runtime/controller.mjs'
import { KkwariError } from '../runtime/host.mjs'
import { streamProtocol, messageLimit } from '../runtime/stream.mjs'
let encoder
function bad() {
  throw new KkwariError('INVALID_RESPONSE')
}
const text = (v) => typeof v === 'string' && v.length > 0
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const only = (v, keys) => object(v) && Object.keys(v).every((k) => keys.includes(k))
const body = {
  view: ['view', 'settles'],
  ping: [],
  end: ['code'],
  result: ['call', 'at'],
  rejected: ['call', 'code', 'path'],
}
const prefix = ['protocol', 'id', 'seq', 'kind']

// JSON.parse discards repeated keys, including escaped spellings. Count
// member separators outside strings before parsing and compare to the keys
// that survived. The integer wire has no decimal or exponent notation.
function parse(raw) {
  encoder ??= new TextEncoder()
  if (typeof raw !== 'string' || raw.length > messageLimit || encoder.encode(raw).length > messageLimit) bad()
  let fields = 0,
    quote = false
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]
    if (quote && c === '\\') i++
    else if (c === '"') quote = !quote
    else if (!quote) {
      if (c === ':') fields++
      if (c === '.' || ((c === 'E' || c === 'e') && raw[i - 1] >= '0' && raw[i - 1] <= '9')) bad()
    }
  }
  const data = JSON.parse(raw)
  function inspect(item, depth) {
    if (depth > 32) bad()
    if (typeof item === 'number' && (!Number.isSafeInteger(item) || Object.is(item, -0))) bad()
    if (typeof item === 'string' && !item.isWellFormed()) bad()
    if (Array.isArray(item)) for (const v of item) inspect(v, depth + 1)
    else if (object(item))
      for (const k of Object.keys(item)) {
        if (!k.isWellFormed()) bad()
        fields--
        inspect(item[k], depth + 1)
      }
  }
  inspect(data, 0)
  if (fields !== 0) bad()
  return data
}
const call = (n) => Number.isSafeInteger(n) && n >= 1 && n <= 4294967295
function validColumn(c) {
  return (
    only(c, ['name', 'label', 'unit', 'columns']) &&
    text(c.name) &&
    text(c.label) &&
    text(c.unit) &&
    (c.unit === 'rows' ? Array.isArray(c.columns) && c.columns.every(validColumn) : c.columns === undefined)
  )
}
function offer(a) {
  return (
    only(a, ['action', 'access', 'description', 'inputSchema']) &&
    text(a.action) &&
    ['local', 'read', 'write'].includes(a.access) &&
    (a.description === undefined || text(a.description)) &&
    (a.inputSchema === undefined || object(a.inputSchema))
  )
}
function validView(v) {
  return (
    only(v, ['protocol', 'revision', 'lang', 'busy', 'columns', 'rows', 'actions', 'code']) &&
    v.protocol === viewProtocol &&
    text(v.revision) &&
    v.revision.length <= 80 &&
    ['ko', 'en'].includes(v.lang) &&
    typeof v.busy === 'boolean' &&
    Array.isArray(v.columns) &&
    v.columns.every(validColumn) &&
    Array.isArray(v.rows) &&
    v.rows.every(object) &&
    Array.isArray(v.actions) &&
    v.actions.every(offer) &&
    (!v.busy || !v.actions.length) &&
    new Set(v.actions.map((a) => a.action)).size === v.actions.length &&
    (v.code === undefined || text(v.code))
  )
}
export function decodeFrame(raw) {
  const p = parse(raw)
  if (
    !object(p) ||
    p.protocol !== streamProtocol ||
    !text(p.id) ||
    !/^[a-zA-Z0-9.-]{1,100}$/.test(p.id) ||
    !Number.isSafeInteger(p.seq) ||
    p.seq < 1 ||
    !text(p.kind) ||
    !Object.hasOwn(body, p.kind) ||
    !only(p, [...prefix, ...body[p.kind]]) ||
    (p.kind === 'view' &&
      (!validView(p.view) || (p.settles !== undefined && (!call(p.settles) || p.view.busy)))) ||
    (p.kind === 'result' && (!Number.isSafeInteger(p.at) || p.at < 1)) ||
    (['result', 'rejected'].includes(p.kind) && !call(p.call)) ||
    (['end', 'rejected'].includes(p.kind) && !text(p.code)) ||
    (p.path !== undefined && !text(p.path))
  )
    bad()
  return p
}
