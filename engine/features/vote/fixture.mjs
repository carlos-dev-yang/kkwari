// In-memory stand-in for a separate voting service. An authenticated
// principal can re-read a receipt, but a request cannot be retargeted.
import { failure } from '../../../backend/common.mjs'

export function createService({ votesUsed = 0, member = false } = {}) {
  const polls = new Map()
  const receipts = new Map()
  const drafts = new Map()
  const revoked = new Set()
  let sequence = 0
  let votesWritten = 0
  function poll(user, pollId) {
    const key = user + '/' + pollId
    // Entitlement comes from the backend account, never the input or channel.
    const limit = member === true && user === 'demo' && pollId === 'club' ? 3 : 1
    if (!polls.has(key)) polls.set(key, { limit, used: votesUsed, resourceVersion: 1 })
    return polls.get(key)
  }
  const fact = (data) => ({ kind: 'fact', api: 1, data: { ...data } })
  function handle({ user, scope }, { action, input }) {
    if (!user || revoked.has(user) || !['propose', 'review'].includes(scope)) return failure('FORBIDDEN')
    const { pollId, candidateId, requestId, resourceVersion } = input
    if (!['open', 'club'].includes(pollId)) return failure('NOT_FOUND')
    const state = poll(user, pollId)
    if (action === 'vote.select') {
      if (!['blue', 'green', 'sand'].includes(candidateId)) return failure('NOT_FOUND')
      const id = 'r-' + user + '-' + pollId + '-' + ++sequence
      const draft = { pollId, candidateId, requestId: id, ...state, applied: false }
      drafts.set(id, { user, draft })
      return fact(draft)
    }
    if (scope !== 'review') return failure('FORBIDDEN')
    const row = drafts.get(requestId)
    if (!row || row.user !== user || row.draft.pollId !== pollId) return failure('NOT_FOUND')
    const receipt = receipts.get(requestId)
    if (action === 'vote.status') return fact(receipt ?? row.draft)
    if (
      action !== 'vote.submit' ||
      row.draft.candidateId !== candidateId ||
      row.draft.resourceVersion !== resourceVersion
    ) {
      return failure('MISMATCHED_INPUT')
    }
    if (receipt) return fact(receipt)
    if (state.used < state.limit && resourceVersion !== state.resourceVersion)
      return failure('STALE_RESOURCE')
    const applied = state.used < state.limit
    if (applied) {
      state.used++
      state.resourceVersion++
      votesWritten++
    }
    const result = { pollId, candidateId, requestId, ...state, applied }
    receipts.set(requestId, result)
    return fact(result)
  }
  return {
    handle,
    revoke: (user) => revoked.add(user),
    compete({ user }, { input: { pollId } }) {
      const state = poll(user, pollId)
      state.used = state.limit
      state.resourceVersion++
    },
    stats: () => ({ votesWritten }),
  }
}
