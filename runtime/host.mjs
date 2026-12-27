// This loop is shared by the Worker, native process bridge, CLI and tests.
// The engine alone decides which effect to issue next, including all delays.
export class KkwariError extends Error {
  // Bundlers may shorten the class identifier. Keep both public names stable.
  static get name() { return 'KkwariError' }
  constructor(code) {
    super(code)
    this.name = KkwariError.name
    this.code = code
  }
}
export { KkwariError as RelayError }

// Reserve room for the settlement envelope inside the engine's 128 KiB frame.
const MAX_OBSERVATION = 120 * 1024

// JSON.stringify drops functions, undefined, symbols and accessors. Avoid
// silently changing an in-memory message before Rust sees the JSON.
export function assertWire(value, depth = 0) {
  const fail = () => {
    throw new KkwariError('INVALID_INPUT')
  }
  if (depth > 32) fail()
  if (value === null || typeof value === 'boolean') return
  if (typeof value === 'string') {
    if (!value.isWellFormed()) fail()
    return
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || Object.is(value, -0)) fail()
    return
  }
  if (typeof value !== 'object') fail()
  const array = Array.isArray(value)
  const proto = Object.getPrototypeOf(value)
  if (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) fail()
  const keys = Reflect.ownKeys(value)
  if (array && (keys.length !== value.length + 1 || keys.some((k, i) => i < value.length && k !== String(i))))
    fail()
  for (const key of keys) {
    if (array && key === 'length') continue
    if (typeof key !== 'string' || !key.isWellFormed() || (array && !/^(0|[1-9][0-9]*)$/.test(key))) fail()
    const d = Object.getOwnPropertyDescriptor(value, key)
    if (!d.enumerable || !Object.hasOwn(d, 'value')) fail()
    assertWire(d.value, depth + 1)
  }
}

export function pause(ms, signal) {
  if (signal.aborted) return Promise.reject(new KkwariError('CLOSED'))
  return new Promise((resolve, reject) => {
    const cancel = () => {
      clearTimeout(timer)
      reject(new KkwariError('CLOSED'))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel)
      resolve()
    }, ms)
    signal.addEventListener('abort', cancel, { once: true })
  })
}

export function createHost({ core, perform, wait = pause, observe, strictEffects = false }) {
  const encoder = new TextEncoder()
  const lifetime = new AbortController()
  const { signal } = lifetime
  let busy = false
  const live = () => {
    if (signal.aborted) throw new KkwariError('CLOSED')
  }

  async function send(message, publish) {
    live()
    if (busy) throw new KkwariError('BUSY')
    if (!['open', 'bind', 'dispatch', 'form', 'invalidate'].includes(message.type))
      throw new KkwariError('INVALID_INPUT')
    busy = true
    try {
      let event = message
      if (message.type === 'form') {
        const { action, input, stamp } = message
        try {
          event = {
            type: 'dispatch',
            action,
            stamp,
            input: await core.decode('form', JSON.stringify({ action, input })),
          }
        } catch (e) {
          const error = new KkwariError('INVALID_INPUT')
          error.diagnostic = e.diagnostic
          throw error
        }
      }
      // A hard ceiling for faulty extensions. No implicit resubmission.
      for (let i = 0; i < 16; i++) {
        live()
        const { frame, error } = await core.exchange(event)
        live()
        if (error) throw new KkwariError(error)
        const { view, effect } = frame
        // Observers receive detached diagnostic data. They cannot rewrite
        // an outgoing request or change the stamp used for its reply.
        if (observe) observe(structuredClone(event), structuredClone(frame))
        publish(view)
        if (!effect) return
        live()
        if (effect.afterMs) await wait(effect.afterMs, signal)
        live()
        const ticket = effect.ticket
        let response
        try {
          response = await perform(effect, signal)
        } catch (error) {
          // A controlled fixture must return explicit failure observations.
          // Treating an exception as an outage could make a broken test pass.
          if (strictEffects) throw new KkwariError('FIXTURE_FAILED')
          response = { kind: 'failure', code: error?.code === 'FORBIDDEN' ? 'FORBIDDEN' : 'TRANSPORT' }
        }
        live()
        try {
          if (response instanceof Uint8Array) {
            if (response.byteLength > MAX_OBSERVATION) throw new KkwariError('LIMIT')
            response = await core.decode('json', response)
          }
          // Recheck with the depth of the containing settle event. An
          // oversized response must become an observation, not a lost ticket.
          assertWire(response, 1)
          if (encoder.encode(JSON.stringify(response)).length > MAX_OBSERVATION) throw new KkwariError('LIMIT')
        } catch {
          response = { kind: 'failure', code: 'INVALID_RESPONSE' }
        }
        event = { type: 'settle', stamp: view.stamp, ticket, response }
      }
      throw new KkwariError('STEP_LIMIT')
    } finally {
      busy = false
    }
  }

  return {
    send,
    async close() {
      if (signal.aborted) return
      lifetime.abort()
      await core.close()
    },
  }
}

// A failed request is an observation, not permission to start a second write.
// A host must supply a concrete allowlisted endpoint. Nothing in the model's
// arguments, an API result or an engine effect is interpreted as a URL.
async function request(url, body, signal, timeoutMs = 5000, headers = {}) {
  assertWire(body)
  const res = await fetch(url, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
    redirect: 'error',
    cache: 'no-store',
  })
  if (!res.ok) throw new KkwariError(res.status === 403 ? 'FORBIDDEN' : 'TRANSPORT')
  return res
}

export async function postJSON(url, body, signal, timeoutMs) {
  return (await request(url, body, signal, timeoutMs)).json()
}

// Preserve bytes across the transport. Only the active Rust codec may
// decode a service observation. Retain enough room for the settle envelope.
export async function readObservation(response) {
  const reader = response.body?.getReader()
  if (!reader) return new Uint8Array()
  const chunks = []
  let n = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    n += value.length
    if (n > MAX_OBSERVATION) {
      await reader.cancel()
      return new Uint8Array()
    }
    chunks.push(value)
  }
  const data = new Uint8Array(n)
  let offset = 0
  for (const bytes of chunks) {
    data.set(bytes, offset)
    offset += bytes.length
  }
  return data
}

export function httpEffects(url, context, settings) {
  return async (effect, signal) => {
    try {
      const response = await request(
        url,
        {
          ...context,
          request: { action: effect.action, input: effect.input },
          ...(settings ? { settings: settings() } : {}),
        },
        signal,
      )
      return await readObservation(response)
    } catch (error) {
      return { kind: 'failure', code: error.code === 'FORBIDDEN' ? 'FORBIDDEN' : 'TRANSPORT' }
    }
  }
}

// A production adapter can bind a server-side credential once. Effect data
// cannot override the URL, headers or the AbortSignal.
export function serviceEffects(url, headers = {}, timeoutMs = 5000) {
  return async ({ action, input }, signal) => {
    const response = await request(url, { action, input }, signal, timeoutMs, headers)
    return readObservation(response)
  }
}
