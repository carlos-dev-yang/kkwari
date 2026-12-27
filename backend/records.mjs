// Exact read-only sample data validated by Rust. No caller-controlled
// expression, predicate, code path, mutable record or backend credential.
import { isDeepStrictEqual } from 'node:util'
import { readFileSync } from 'node:fs'
import { inputs } from '../node/locations.mjs'
import { validate } from '../node/guard.mjs'
import { failure } from './common.mjs'
export function records(name, file) {
  let rows
  try {
    rows = validate('records/' + name, readFileSync(inputs() + file))
  } catch (error) {
    if (error.diagnostic) error.diagnostic.file = file
    throw error
  }
  return {
    createService() {
      let revoked = false
      return {
        revoke() {
          revoked = true
        },
        stats: () => ({}),
        handle(_principal, { action, input }) {
          if (revoked) return failure('FORBIDDEN')
          const row = rows.find((r) => r.action === action && isDeepStrictEqual(r.input, input))
          return row ? { kind: 'fact', api: 1, data: structuredClone(row.data) } : failure('NOT_FOUND')
        },
      }
    },
  }
}
