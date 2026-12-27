import { failure } from '../../../backend/common.mjs'
// Deliberately independent of the SQLite catalogue and supply fixture.
const offers = [
  { vendorId: 'b', inventory: 5, unitKrw: 1000, deliveryKrw: 1300 },
  { vendorId: 'a', inventory: 8, unitKrw: 1400, deliveryKrw: 500 },
  { vendorId: 'c', inventory: 1, unitKrw: 1200, deliveryKrw: 0 },
  { vendorId: 'd', inventory: 0, unitKrw: 10, deliveryKrw: 0 },
]
export function createService() {
  let revision = 1,
    serial = 0,
    revoked = false
  const saved = new Map()
  const fact = (data) => ({ kind: 'fact', api: 1, data })
  return {
    revoke() {
      revoked = true
    },
    compete() {
      revision++
    },
    stats: () => ({ estimatesSaved: saved.size }),
    handle({ scope }, { action, input }) {
      if (revoked) return failure('FORBIDDEN')
      if (action === 'press.estimate')
        return fact({ ...input, revision, reference: 'job-' + ++serial, offers })
      if (scope !== 'review') return failure('FORBIDDEN')
      if (action === 'press.save') {
        if (input.revision !== revision) return failure('STALE_RESOURCE')
        saved.set(input.reference, { ...input, saved: true })
      }
      const value = saved.get(input.reference)
      return value ? fact(value) : failure('NOT_FOUND')
    },
  }
}
