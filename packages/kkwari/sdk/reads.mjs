// Loaded only by the Worker of an app with a compiled public GET mapping.
// The effect has already passed Rust's scope, request and scalar checks.
import { KkwariError } from './runtime/host.mjs'

export function request(route, module, input, signal) {
  const url = new URL(route.path, location.origin)
  if (route.module !== module || url.origin !== location.origin || url.pathname !== route.path)
    throw new KkwariError('INCOMPATIBLE')
  for (const [key, name] of route.query)
    if (Object.hasOwn(input, key)) url.searchParams.append(name, input[key])
  return fetch(url, {
    method: 'GET',
    mode: 'same-origin',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    cache: 'no-store',
    headers: { accept: 'application/json' },
    signal,
  })
}

export function observation(route, core, api, bytes) {
  const invalid = { kind: 'failure', code: 'INVALID_RESPONSE' }
  let raw
  try {
    // Even unselected fields must pass the original byte-level decoder.
    raw = core.decode('json', bytes)
  } catch {
    return invalid
  }
  const data = Object.create(null)
  for (const [field, parts] of route.reply) {
    let value = raw
    for (const part of parts) {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) return invalid
      if (!Object.hasOwn(value, part)) {
        value = undefined
        break
      }
      value = value[part]
    }
    // Missing and explicit null remain distinct. Rust's typed reply codec
    // decides whether this field is optional and validates the whole record.
    if (value !== undefined) data[field] = value
  }
  return { kind: 'fact', api, data }
}
