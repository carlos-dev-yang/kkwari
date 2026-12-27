import { validate } from '../node/guard.mjs'
import { KkwariError } from '../runtime/host.mjs'

export async function readBody(req, max, mode, decode = validate) {
  return decode(mode, await readBytes(req, max))
}

export async function readBytes(req, max) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new KkwariError('INVALID_INPUT')
  const chunks = []
  let length = 0
  for await (const chunk of req) {
    length += chunk.length
    if (length > max) throw new KkwariError('TOO_LARGE')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
