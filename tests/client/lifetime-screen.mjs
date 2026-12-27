// Test-only replacement for the room summary. Hold even cancelled work so
// that the test controls completion order. The SDK is the one shipped by Go.
import { readers } from './kkwari.js'

export function mount({ main, controller }) {
  const total = controller.select((s) => s.shop?.rows[0]?.totalKrw)
  const label = document.createElement('output')
  label.dataset.prepared = ''
  main.append(label)
  const probe = globalThis.displayProbe ??= { jobs: [], rendered: [] }
  probe.peek = total.getSnapshot
  probe.retain = () => {
    const { shop } = readers(controller)
    const adjust = shop.view.getSnapshot().mutate.adjust
    const query = shop.query.orderHistory
    if (typeof adjust !== 'function' || typeof query !== 'function') throw Error('Missing live capability')
    probe.afterDenial = async () => {
      const late = readers(controller).shop
      const first = []
      late.totalKrw.watch((value) => { first.push(value === undefined) })()
      const cleared = [shop, late].every((reader) =>
        reader.totalKrw.getSnapshot() === undefined && reader.totalKrw.getServerSnapshot() === undefined &&
        reader.view.getSnapshot() === undefined)
      const results = await Promise.allSettled([
        adjust({ sku: 'blue', direction: 'add' }), query(), late.query.orderHistory(),
      ])
      return { cleared, first, attempts: results.map(r => r.status === 'rejected' ? r.reason.code : 'accepted') }
    }
    return shop.totalKrw.getSnapshot()
  }
  return total.watchLatest(
    (amount, signal) => {
      const work = Promise.withResolvers()
      probe.jobs.push({ amount, signal, release: () => work.resolve(amount) })
      return work.promise
    },
    (amount) => {
      label.textContent = amount === undefined ? '' : String(amount)
      if (amount !== undefined) probe.rendered.push(amount)
    },
  )
}
