import { startKkwari } from './dist/kkwari/index.mjs'

// @ts-expect-error a public read uses its own endpoint, even in an app with a host
await startKkwari({ lang: 'ko' })
const { controller } = await startKkwari({ endpoint: '/public/stock' })
const { stock, market } = controller.getSnapshot()
const read = stock?.actions.find((a) => a.action === 'stock.read')
if (read) {
  const result = await controller.send(read, { itemId: 'blue' })
  const remaining: number | undefined = result.rows[0]?.available
  // @ts-expect-error a stock receipt has no order amount
  result.rows[0]?.totalKrw
}
const adjust = market?.actions.find((a) => a.action === 'market.adjust')
if (adjust) {
  const result = await controller.send(adjust, new FormData())
  const due: number | undefined = result.rows[0]?.totalKrw
  // @ts-expect-error the actor comes from the authenticated session
  await controller.send(adjust, { sku: 'blue', direction: 'add', actor: 'jun' })
}
