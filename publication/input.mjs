// A public form is not an open RPC endpoint. The server owns the action.
// Keep duplicate form entries and original JSON bytes through Rust validation.
import { validate } from '../node/guard.mjs'
import { fail } from './core.mjs'

export function decodeInput(type, bytes) {
  const action = 'press.estimate'
  if (type === 'application/json') {
    const input = validate('json', bytes)
    return validate('command', JSON.stringify({ action, input })).input
  }
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    fail('INVALID_ENCODING', '$.input')
  }
  if (/%(?![\da-fA-F]{2})/.test(text)) fail('INVALID_ENCODING', '$.input')
  const input = [...new URLSearchParams(text)]
  return validate('form', JSON.stringify({ action, input }))
}
