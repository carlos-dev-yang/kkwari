import { failure } from '../../../backend/common.mjs'

export function createService() {
  const prices = new Map([
    ['a', 1400],
    ['b', 1000],
  ])
  const offers = new Map()
  let version = 1,
    serial = 0,
    changes = 0,
    revoked = false
  const fact = (data) => ({ kind: 'fact', api: 1, data: { ...data } })
  return {
    compete() {
      version++
    },
    stats: () => ({ priceChanges: changes }),
    revoke() {
      revoked = true
    },
    handle({ scope }, { action, input }) {
      if (revoked || scope !== 'review') return failure('FORBIDDEN')
      if (action === 'rates.read') {
        if (!prices.has(input.vendorId)) return failure('NOT_FOUND')
        const row = {
          ...input,
          unitKrw: prices.get(input.vendorId),
          revision: version,
          reference: 'change-' + ++serial,
          applied: false,
        }
        offers.set(row.reference, row)
        return fact(row)
      }
      const row = offers.get(input.reference)
      if (!row) return failure('NOT_FOUND')
      if (action === 'rates.status') return row.applied ? fact(row) : failure('NOT_FOUND')
      if (row.vendorId !== input.vendorId || (row.applied && row.unitKrw !== input.unitKrw))
        return failure('MISMATCHED_INPUT')
      if (row.applied) return fact(row)
      if (version !== input.revision || row.revision !== version) return failure('STALE_RESOURCE')
      prices.set(row.vendorId, input.unitKrw)
      changes++
      Object.assign(row, { unitKrw: input.unitKrw, revision: ++version, applied: true })
      const nextReference = 'change-' + ++serial
      offers.set(nextReference, { ...row, reference: nextReference, applied: false })
      return fact({ ...row, nextReference })
    },
  }
}
