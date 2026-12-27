import { KkwariError } from '../runtime/host.mjs'

// Only Rust can issue a plan. A prepared GET is a single-use observation,
// scoped to one dispatch in this task. No response cache for UI callers.
export function prepareReads({ core, signal, perform, notify }) {
  let staged
  return {
    async prepare(action) {
      if (core.planRead(action) !== action) throw new KkwariError('NOT_ALLOWED')
      signal.throwIfAborted()
      let reply
      notify?.('refresh')
      try {
        reply = await perform({ action, input: {} }, signal)
      } catch (e) {
        signal.throwIfAborted()
        reply = { kind: 'failure', code: e?.code === 'FORBIDDEN' ? 'FORBIDDEN' : 'TRANSPORT' }
      }
      // No usable observation reached the task. This is a failed transport
      // attempt, not a new market/feed fact. Keep the confirmed state
      // available locally. Never use this path for a command or receipt.
      if (
        reply?.kind === 'failure' &&
        ['TRANSPORT', 'TIMEOUT', 'UNAVAILABLE', 'RATE_LIMITED'].includes(reply.code)
      ) {
        notify?.('retry')
        return null
      }
      notify?.('live')
      return async (consume) => {
        if (!reply || staged) throw new KkwariError('INVALID_SEQUENCE')
        signal.throwIfAborted()
        staged = { action, reply }
        reply = undefined
        try {
          return await consume()
        } finally {
          staged = undefined
        }
      }
    },
    perform(effect, cancel) {
      if (!staged) return perform(effect, cancel)
      const { action, reply } = staged
      staged = undefined
      // Check the newly issued effect. Its ticket belongs to the current
      // state, which may now be several local transitions ahead.
      if (effect.action !== action || effect.afterMs !== 0 || Object.keys(effect.input).length)
        return { kind: 'failure', code: 'INVALID_RESPONSE' }
      return reply
    },
  }
}
