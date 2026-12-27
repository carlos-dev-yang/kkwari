// Deterministic service for offline checks only. Each scenario starts with fresh data.
const failure = (code) => ({ kind: 'failure', code })

export function createService() {
  const products = [
    { sku: 'blue', title: '블루 가든', category: 'art', unitKrw: 28000, available: 2, quantity: 0 },
  ]
  const orders = [],
    operations = new Map()
  let revision = 1,
    cartRevision = 1,
    revoked = false
  const fact = (reference, outcome, subject) => ({
    kind: 'fact',
    api: 1,
    data: structuredClone({
      reference,
      nextReference: 'm' + revision,
      revision,
      cartRevision,
      delivery: { freeFromKrw: 50000, feeKrw: 3000 },
      outcome,
      subject,
      products,
      orders,
      ...(['order', 'cancel'].includes(outcome)
        ? { confirmed: orders.find((o) => o.orderNumber === subject) }
        : {}),
    }),
  })
  return {
    stats: () => ({ marketOrders: orders.length }),
    revoke() {
      revoked = true
    },
    handle(principal, { action, input }) {
      if (revoked || principal.scope !== 'review') return failure('FORBIDDEN')
      if (action === 'market.read') return fact('read', 'read', 'none')
      if (action === 'market.history') {
        const rangeId = '0123456789abcdef0123456789abcdef'
        const cursor = input.cursor
        const nextCursor = rangeId + '_F000005_1'
        if (cursor !== 'first' && cursor !== nextCursor) return failure('STALE_RESOURCE')
        const remaining = cursor === 'first' ? 31 : 1
        const entries = Array.from({ length: Math.min(remaining, 30) }, (_, i) => ({
          orderNumber: 'F' + String((remaining - i) * 2 + 1).padStart(6, '0'),
          placedAt: 200,
          stage: remaining === 1 ? 'cancelled' : 'ordered',
          amountKrw: 31000,
          items: '블루 가든 × 1',
          quantity: 1,
        }))
        const data = { cursor, rangeId, remaining, entries }
        if (remaining > 30) data.nextCursor = nextCursor
        return { kind: 'fact', api: 1, data }
      }
      const { reference, sku, quantity, orderNumber } = input
      if (action === 'market.status') return operations.get(reference) ?? failure('NOT_FOUND')
      if (reference !== 'm' + revision || (action !== 'market.cancel' && input.cartRevision !== cartRevision))
        return failure('STALE_RESOURCE')
      const product = products[0]
      let outcome, subject
      if (action === 'market.adjust' && sku === 'blue' && quantity <= product.available) {
        product.quantity = quantity
        outcome = 'cart'
        subject = sku
        cartRevision++
      } else if (action === 'market.clear') {
        product.quantity = 0
        outcome = 'clear'
        subject = 'none'
        cartRevision++
      } else if (action === 'market.order' && product.quantity === 1 && input.dueKrw === 31000) {
        outcome = 'order'
        subject = 'F' + (revision + 1)
        orders.unshift({
          orderNumber: subject,
          placedAt: 200,
          stage: 'ordered',
          amountKrw: 31000,
          items: '블루 가든 × 1',
          quantity: 1,
        })
        product.available--
        product.quantity = 0
        cartRevision++
      } else if (action === 'market.cancel' && orderNumber === orders[0]?.orderNumber) {
        outcome = 'cancel'
        subject = orderNumber
        orders[0].stage = 'cancelled'
        product.available++
      } else return failure('INVALID_INPUT')
      revision++
      const response = fact(reference, outcome, subject)
      operations.set(reference, response)
      return response
    },
  }
}
