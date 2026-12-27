// Isolated stand-in for the EXISTING service. Only this layer may change
// inventory or decide whether approval is valid. A lab run owns exactly one
// instance. There is deliberately no durable engine storage or hand-off.
export const workshop = Object.freeze({
  workshopId: 'ws-7',
  title: '리소그래프 포스터 워크숍',
  startsAt: '2027-03-20T14:00:00+09:00',
  endsAt: '2027-03-20T16:00:00+09:00',
  venue: '성수동 프린트 스튜디오',
  remainingSeats: 1,
  resourceVersion: 41,
})
export const baseTime = Date.parse('2027-03-18T13:00:00+09:00')
import { failure, owner } from './common.mjs'
export { failure, owner }
const rival = Object.freeze({ user: 'other', scope: 'review' })
const exact = (obj, keys) =>
  obj &&
  typeof obj === 'object' &&
  !Array.isArray(obj) &&
  Object.keys(obj).length === keys.length &&
  keys.every((k) => Object.hasOwn(obj, k))
const readFields = ['workshopId']
const prepareFields = ['workshopId', 'operationId', 'resourceVersion', 'quantity']
const decisionFields = ['workshopId', 'operationId', 'resourceVersion', 'proposalId']

export function bookingService({ seats = 1, now = baseTime } = {}) {
  const info = { ...workshop, remainingSeats: seats }
  const records = new Map()
  const revoked = new Set()
  let deductions = 0
  function key(user) {
    return 'op-' + user
  }
  function current(user) {
    const record = records.get(user)
    if (record?.outcome === 'proposed' && record.expiresAt <= now) record.outcome = 'expired'
    return record
  }
  function fact({ user, scope }) {
    const data = { workshop: { ...info }, checkedAt: now }
    if (scope !== 'public') {
      const row = current(user)
      if (row) {
        data.operation = { ...row }
        if (scope !== 'review' || row.outcome !== 'proposed') delete data.operation.proposalId
      } else {
        data.draftId = key(user)
      }
    }
    return { kind: 'fact', api: 1, data }
  }

  // The fixture changes a row and the seat counter synchronously. A real
  // backend must enforce these checks atomically in its own datastore.
  function handle(principal, request) {
    const { user, scope } = principal
    if (!user || revoked.has(user) || !['public', 'propose', 'review'].includes(scope))
      return failure('FORBIDDEN')
    if (!exact(request, ['action', 'input'])) return failure('INVALID_INPUT')
    const { action, input } = request
    if (input?.workshopId !== info.workshopId) return failure('NOT_FOUND')
    if (action === 'workshop.read')
      return exact(input, readFields) ? fact(principal) : failure('INVALID_INPUT')
    if (scope === 'public') return failure('FORBIDDEN')
    if (action === 'reservation.status' && exact(input, readFields)) return fact(principal)
    if (input.operationId !== key(user)) return failure('NOT_FOUND')
    if (action === 'reservation.status') {
      return exact(input, [...readFields, 'operationId']) ? fact(principal) : failure('INVALID_INPUT')
    }
    const row = current(user)
    if (action === 'reservation.prepare') {
      if (
        !exact(input, prepareFields) ||
        input.quantity !== 1 ||
        !Number.isSafeInteger(input.resourceVersion)
      ) {
        return failure('INVALID_INPUT')
      }
      if (row)
        return row.resourceVersion === input.resourceVersion ? fact(principal) : failure('MISMATCHED_INPUT')
      records.set(user, {
        operationId: key(user),
        workshopId: info.workshopId,
        proposalId: 'p-' + user,
        quantity: 1,
        resourceVersion: input.resourceVersion,
        expiresAt: now + 600000,
        outcome:
          info.remainingSeats > 0 && info.resourceVersion === input.resourceVersion ? 'proposed' : 'full',
      })
      return fact(principal)
    }
    if (scope !== 'review' || !['reservation.confirm', 'reservation.decline'].includes(action)) {
      return failure('FORBIDDEN')
    }
    if (
      !row ||
      !exact(input, decisionFields) ||
      input.proposalId !== row.proposalId ||
      input.resourceVersion !== row.resourceVersion
    )
      return failure('MISMATCHED_INPUT')
    if (row.outcome !== 'proposed') return fact(principal)
    if (action === 'reservation.decline') row.outcome = 'rejected'
    else if (info.remainingSeats === 0 || row.resourceVersion !== info.resourceVersion) row.outcome = 'full'
    else {
      info.remainingSeats--
      info.resourceVersion++
      deductions++
      row.outcome = 'booked'
    }
    return fact(principal)
  }

  function compete() {
    if (current(rival.user)) return
    const input = {
      workshopId: info.workshopId,
      operationId: key(rival.user),
      resourceVersion: info.resourceVersion,
    }
    handle(rival, { action: 'reservation.prepare', input: { ...input, quantity: 1 } })
    handle(rival, {
      action: 'reservation.confirm',
      input: { ...input, proposalId: current(rival.user).proposalId },
    })
  }
  return {
    handle,
    compete,
    advance(ms) {
      now += ms
    },
    revoke(user) {
      revoked.add(user)
    },
    stats() {
      return {
        remainingSeats: info.remainingSeats,
        deductions,
        bookedByOwner: current(owner.user)?.outcome === 'booked',
        proposals: records.size,
      }
    },
  }
}
