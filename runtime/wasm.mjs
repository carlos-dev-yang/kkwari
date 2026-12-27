// No bindgen, polyfills or browser globals. A mailbox is private to each
// WebAssembly instance. Always reacquire its buffer after a call can grow it.
import { assertWire, KkwariError } from './host.mjs'

export function wasmCore(module) {
  const encoder = new TextEncoder()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let port = new WebAssembly.Instance(module).exports
  function transfer(op, bytes, prefix = new Uint8Array()) {
    if (!port) throw new KkwariError('CLOSED')
    const length = prefix.length + bytes.length
    const ptr = port.reserve(length)
    if (!ptr) throw new KkwariError('INVALID_INPUT')
    const buf = new Uint8Array(port.memory.buffer, ptr, length)
    buf.set(prefix)
    buf.set(bytes, prefix.length)
    const result = port[op]()
    const output = new Uint8Array(port.memory.buffer, result, port.length())
    return JSON.parse(decoder.decode(output))
  }
  return {
    exchange: (event) => transfer('exchange', encoder.encode(JSON.stringify(event))),
    planRead: (action) => transfer('plan_read', encoder.encode(JSON.stringify(action))),
    planEffect: (action) => transfer('plan_effect', encoder.encode(JSON.stringify(action))),
    query(action, input, response) {
      assertWire(input)
      const { value, error } = transfer('query', encoder.encode(JSON.stringify({ action, input, response })))
      if (error) throw new KkwariError(error)
      return value
    },
    decode(mode, raw) {
      const bytes = typeof raw === 'string' ? encoder.encode(raw) : raw
      const { error, value } = transfer('decode', bytes, encoder.encode(mode + '\n'))
      if (error) throw Object.assign(new KkwariError('INVALID_INPUT'), { diagnostic: error })
      return value
    },
    close() {
      port = null
    },
  }
}
