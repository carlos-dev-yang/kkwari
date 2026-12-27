// Transport metadata for the loopback demonstration. Rust decodes the
// original bytes (including duplicate keys) and validates each grant set
// during bind. Only presentation data may pass to the render thread.
import { joinSignals } from '../runtime/operation.mjs'
import { readObservation, KkwariError } from '../runtime/host.mjs'
export async function readSession(io, signal) {
  const { signal: deadline, dispose } = joinSignals(signal, AbortSignal.timeout(5000))
  try {
    const r = await io.request('/v1/session', { cache: 'no-store', redirect: 'error', signal: deadline })
    if (r.status === 403 || r.status === 401) throw new KkwariError('FORBIDDEN')
    if (!r.ok) throw new KkwariError('DISCONNECTED')
    return await readObservation(r)
  } catch (e) {
    if (signal.aborted || e instanceof KkwariError) throw e
    throw new KkwariError(deadline.aborted ? 'TIMEOUT' : 'DISCONNECTED')
  } finally {
    dispose()
  }
}
const bad = () => {
  throw new KkwariError('INVALID_RESPONSE')
}
const record = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
const word = (v) => typeof v === 'string' && /^[a-z][a-z0-9]{0,31}$/.test(v)
function entries(rows, links) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 32) bad()
  const seen = new Set(),
    origins = new Set()
  for (const r of rows) {
    if (
      !record(r) ||
      !word(r.name) ||
      seen.has(r.name) ||
      typeof r.label !== 'string' ||
      !r.label.trim() ||
      r.label.length > 80 ||
      typeof r.url !== 'string'
    )
      bad()
    if (links && !['vote', 'host', 'wall'].includes(r.page)) bad()
    const suffix = links ? '/' + r.page : ''
    const origin = links ? r.url.slice(0, -suffix.length) : r.url
    if (
      !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(origin) ||
      r.url !== origin + suffix ||
      origins.has(origin) ||
      new URL(origin).origin !== origin
    )
      bad()
    if (Object.keys(r).length !== (links ? 4 : 3)) bad()
    seen.add(r.name)
    origins.add(origin)
  }
}
// Before starting any of the parallel jobs, validate the full grant map
// against the compiled contracts. Individual task binding in Rust still
// decides which data and commands may enter a snapshot.
export function session(core, bytes, origin, registry) {
  try {
    const value = core.decode('json', bytes)
    if (!record(value) || value.protocol !== 'relay.session/1' || Object.keys(value).length !== 5) bad()
    const { actor, permissions, accounts, links } = value
    if (!word(actor) || !record(permissions)) bad()
    for (const [key, list] of Object.entries(permissions)) {
      if (!word(key) || !Object.hasOwn(registry, key) || !Array.isArray(list) || list.length > 32) bad()
      const { grants, readGrant } = registry[key].binding
      if (
        !list.includes(readGrant) ||
        new Set(list).size !== list.length ||
        !list.every((g) => grants.includes(g))
      )
        bad()
    }
    entries(links, true)
    entries(accounts, false)
    if (!links.some((l) => l.name === actor && new URL(l.url).origin === origin)) bad()
    if (
      !accounts.every((a) =>
        links.some((l) => l.name === a.name && l.label === a.label && l.url === a.url + '/vote'),
      )
    )
      bad()
    return { identity: { actor, permissions }, display: { actor, accounts, links } }
  } catch {
    bad()
  }
}
export function verifyIdentity(previous, next) {
  const entries = Object.entries(previous.permissions)
  if (next.actor !== previous.actor || Object.keys(next.permissions).length !== entries.length)
    throw new KkwariError('FORBIDDEN')
  for (const [module, grants] of entries) {
    const received = next.permissions[module]
    if (
      !Object.hasOwn(next.permissions, module) ||
      !Array.isArray(received) ||
      grants.length !== received.length ||
      new Set(received).size !== received.length ||
      !grants.every((g) => received.includes(g))
    )
      throw new KkwariError('FORBIDDEN')
  }
}
