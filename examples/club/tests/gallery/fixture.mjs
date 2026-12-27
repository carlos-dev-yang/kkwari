// Deterministic service for offline checks only. Each scenario starts with fresh data.
const failure = (code) => ({ kind: 'failure', code })

export function createService() {
  const operations = new Map()
  let revoked = false
  const row = {
    revision: 1,
    turn: 1,
    round: 1,
    open: true,
    timed: false,
    remaining: 0,
    choice: 'none',
    works: [
      { sku: 'blue', title: '블루 가든', votes: 0 },
      { sku: 'coast', title: '여름의 해안', votes: 0 },
      { sku: 'sun', title: '오후의 온도', votes: 0 },
    ],
  }
  const fact = (reference, outcome) => ({
    kind: 'fact',
    api: 1,
    data: structuredClone({ ...row, reference, nextReference: 'g' + row.turn, outcome }),
  })
  return {
    revoke() {
      revoked = true
    },
    stats: () => ({ galleryWrites: operations.size }),
    handle(principal, { action, input }) {
      if (revoked || principal.scope !== 'review') return failure('FORBIDDEN')
      const kind = action.slice(8)
      if (kind === 'read') return fact('read', 'read')
      const { reference, turn, round, sku, seconds } = input
      if (kind === 'status' || kind === 'audit') return operations.get(reference) ?? failure('NOT_FOUND')
      if (reference !== 'g' + row.turn || turn !== row.turn || round !== row.round)
        return failure('STALE_RESOURCE')
      switch (kind) {
        case 'cast':
          row.choice = sku
          break
        case 'timer':
          row.timed = true
          row.remaining = seconds
          break
        case 'finish':
          row.open = false
          row.remaining = 0
          break
        case 'next':
          row.round++
          row.choice = 'none'
          row.open = true
          row.timed = false
          break
        default:
          return failure('INVALID_INPUT')
      }
      for (const work of row.works) work.votes = work.sku === row.choice ? 1 : 0
      row.turn++
      row.revision++
      const committed = fact(reference, kind)
      operations.set(reference, committed)
      return committed
    },
  }
}
