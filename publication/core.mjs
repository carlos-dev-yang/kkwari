// Shared value utilities. Nothing here opens an engine, database or socket.
import { createHash } from 'node:crypto'
export const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
export { fail, freeze, trustedUrl, originOf } from './values.mjs'
