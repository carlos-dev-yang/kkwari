// A, B and BW share this small subset of market rules. No clock, DOM, or I/O.
type Product = { sku: string; unitKrw: number; quantity: number; available: number }
type Sale = { orderNumber: string; amountKrw: number; quantity: number }
export type Packet = {
  revision: number
  cartRevision: number
  products: Product[]
  delivery: { freeFromKrw: number; feeKrw: number }
  orders: Sale[]
  reference: string
  nextReference: string
  outcome: string
  subject: string
  confirmed?: Sale
}
export type Write = { reference: string; cartRevision: number } & (
  | { sku: string; quantity: number }
  | { dueKrw: number }
)
export type Command = 'add' | 'review' | 'back' | 'order' | 'status'
export type State = {
  version: number
  packet?: Packet
  wanted: number
  reviewing: boolean
  pending?: Write
  checking?: boolean
}
export const empty: State = { version: 0, wanted: 0, reviewing: false }
export type Event =
  | { hint: number }
  | { reviewing: boolean }
  | { begin: Write }
  | { packet: Packet }
  | { checking: boolean }

export function refresh(s: State) {
  return !s.pending && (!s.packet || s.wanted > s.packet.revision)
}

export function reduce(s: State, e: Event): State {
  const version = s.version + 1
  if ('hint' in e) {
    if (e.hint <= Math.max(s.wanted, s.packet?.revision ?? 0)) return s
    return { ...s, version, wanted: e.hint }
  }
  if ('reviewing' in e) return { ...s, version, reviewing: e.reviewing }
  if ('begin' in e) return { ...s, version, pending: e.begin, checking: true, reviewing: false }
  if ('checking' in e) return { ...s, version, checking: e.checking }
  const p = e.packet
  if (s.packet && (p.revision < s.packet.revision || p.cartRevision < s.packet.cartRevision))
    throw Error('outdated packet')
  const old = s.pending
  if (!old) {
    if (p.reference !== 'read' || p.outcome !== 'read') throw Error('expected a store read')
  } else {
    if (p.reference !== old.reference || p.cartRevision <= old.cartRevision) throw Error('wrong receipt')
    if ('dueKrw' in old) {
      if (p.outcome !== 'order' || p.confirmed?.orderNumber !== p.subject ||
          p.confirmed.amountKrw !== old.dueKrw || p.confirmed.quantity !== totals(s.packet!).units)
        throw Error('wrong order')
    } else if (p.outcome !== 'cart' || p.subject !== old.sku ||
        (p.cartRevision === old.cartRevision + 1 &&
          p.products.find(x => x.sku === old.sku)?.quantity !== old.quantity)) throw Error('wrong cart')
  }
  const reviewing = s.reviewing && !old && s.packet?.cartRevision === p.cartRevision && totals(p).canBuy
  return { version, wanted: s.wanted, packet: p, reviewing }
}

function totals(p: Packet) {
  const units = p.products.reduce((n, x) => n + x.quantity, 0)
  const subtotal = p.products.reduce((n, x) => n + x.unitKrw * x.quantity, 0)
  const shipping = units && subtotal < p.delivery.freeFromKrw ? p.delivery.feeKrw : 0
  const canBuy = units > 0 && p.products.every(x => x.quantity <= x.available)
  return { units, subtotal, shipping, total: subtotal + shipping, canBuy }
}

export function view(s: State) {
  const p = s.packet
  if (!p) return
  const amounts = totals(p)
  const blue = p.products.find(x => x.sku === 'blue')!
  const actions: Command[] = []
  if (s.pending) {
    if (!s.checking) actions.push('status')
  } else if (s.reviewing) {
    actions.push('back')
    if (!refresh(s)) actions.push('order')
  } else {
    if (!refresh(s) && blue.quantity < Math.min(10, blue.available)) actions.push('add')
    if (amounts.canBuy) actions.push('review')
  }
  return {
    version: s.version, ...amounts, reviewing: s.reviewing, refreshing: refresh(s), actions,
    orders: p.orders.map(o => o.orderNumber),
  }
}

export function write(s: State, command: 'order' | 'add'): Write {
  const p = s.packet!
  const next = { reference: p.nextReference, cartRevision: p.cartRevision }
  if (command === 'order') return { ...next, dueKrw: totals(p).total }
  const blue = p.products.find(x => x.sku === 'blue')!
  return { ...next, sku: blue.sku, quantity: blue.quantity + 1 }
}
