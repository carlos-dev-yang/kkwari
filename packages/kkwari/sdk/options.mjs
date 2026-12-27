import binding from './binding.mjs'
import { KkwariError } from './runtime/host.mjs'

const { external } = binding
const allowEndpoint = external || (!binding.host && !binding.reads)
export const sessionName = (value) => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value)

// WebKit may send Origin: null when the Worker inherits no-referrer. Limit
// both kinds of POST to this origin and allocate fresh headers per request.
export function effectPost({ action, input }, signal) {
  return {
    method: 'POST',
    mode: 'same-origin',
    credentials: 'same-origin',
    referrerPolicy: 'strict-origin',
    redirect: 'error',
    cache: 'no-store',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, input }),
    signal,
  }
}

// Check the same small configuration in both realms. The Worker never takes
// its module list, grants or catalogue of permitted actions from the page.
export function readOptions(input = {}) {
  const options = Object.create(null)
  let checking
  try {
    if (!input || typeof input !== 'object' || ![null, Object.prototype].includes(Object.getPrototypeOf(input)))
      throw new Error()
    for (const key of Reflect.ownKeys(input)) {
      checking = key
      const field = Object.getOwnPropertyDescriptor(input, key)
      if (key !== 'lang' && !(allowEndpoint && key === 'endpoint')) throw new Error()
      if (!Object.hasOwn(field, 'value')) throw new Error()
      options[key] = field.value
    }
    const { endpoint, lang = 'en' } = options
    checking = 'lang'
    if (lang !== 'en' && lang !== 'ko') throw new Error()
    if (endpoint === undefined && !external) return { lang }
    checking = 'endpoint'
    // Use the document/Worker origin, never an HTML base or a business value.
    if (
      typeof endpoint !== 'string' ||
      !endpoint.isWellFormed() ||
      !endpoint.startsWith('/') ||
      endpoint.startsWith('//') ||
      /[\x00-\x20\x7f\\?#]/.test(endpoint) ||
      new URL(endpoint, location.origin).origin !== location.origin
    )
      throw new Error()
    return { endpoint, lang }
  } catch {
    const error = new KkwariError('INVALID_INPUT')
    if (checking === 'endpoint') error.path = '$.endpoint'
    throw error
  }
}
