// No platform imports. Used by the offline publisher and by optional read-only clients.
export function fail(code, path = '$', expected) {
  throw Object.assign(new Error(code), { code, diagnostic: { code, path, expected } })
}
export function freeze(value) {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const v of Object.values(value)) freeze(v)
    Object.freeze(value)
  }
  return value
}

export function trustedUrl(input, at = '$.origin') {
  let url
  try {
    url = new URL(input)
  } catch {
    fail('INVALID_URL', at)
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  const domain = url.hostname
  if (
    domain.length > 253 ||
    (!(domain.startsWith('[') && domain.endsWith(']')) &&
      !domain.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))
  )
    fail('INVALID_URL', at, 'DNS host name or IP address')
  if (
    typeof input !== 'string' ||
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
    (input !== url.href && input !== url.origin)
  )
    fail('INVALID_URL', at, 'HTTPS or loopback HTTP')
  return url
}
export function originOf(input) {
  const url = trustedUrl(input)
  if (url.pathname !== '/') fail('INVALID_ORIGIN')
  return url.origin
}
