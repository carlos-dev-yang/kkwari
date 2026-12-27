// The absolute import is external to the experiment build.
import { startKkwari, readers, confirmed } from '/assets/kkwari.js'
import { external, probe } from './screen.jsx'

const app = await startKkwari('shop', {
  transport: 'sse',
  observe(event) {
    if (event.type === 'compile') probe.compile = { source: event.source, ms: event.readyMs }
    if (event.type === 'instance') probe.initMs = event.initMs
  },
})

external(readers(app.controller).shop.view, frame => {
  const row = frame?.row
  if (!row) return
  const { mutate } = frame
  const offered = {
    add: row.products.find(item => item.sku === 'blue')?.canAdd && mutate.adjust,
    review: mutate.review, back: mutate.back, order: mutate.order, status: mutate.status,
  }
  return {
    units: row.units, subtotal: row.subtotalKrw, shipping: row.shippingKrw, total: row.totalKrw,
    reviewing: row.reviewing,
    refreshing: !!((mutate.back && !mutate.order) || (mutate.review && !mutate.adjust)),
    actions: Object.keys(offered).filter(key => offered[key]),
    orders: row.orders.map(sale => sale.orderNumber),
    async send(command) {
      const run = offered[command]
      const receipt = await (command === 'add' ? run({ sku: 'blue', direction: 'add' }) : run())
      if (!(await confirmed(receipt))) throw Error(receipt.code || 'unconfirmed')
      const result = receipt.rows[0]
      return { order: result?.outcome === 'order' ? result.subject : undefined }
    },
  }
})
