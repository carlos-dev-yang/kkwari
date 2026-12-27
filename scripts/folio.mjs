import { compile } from './compile.mjs'
import { resolve } from 'node:path'
compile()
const { startFolio } = await import('../server/folio/site.mjs')
const file = resolve(process.env.FOLIO_DB ?? '.relay/folio/store.json')
const app = await startFolio({
  base: Number(process.env.FOLIO_PORT ?? 4310),
  port: Number(process.env.FOLIO_API_PORT ?? 4319),
  delivery: {
    freeFromKrw: process.env.FOLIO_FREE_FROM_KRW,
    feeKrw: process.env.FOLIO_FEE_KRW,
  },
  file,
})
console.log('Folio · 로컬 주문과 커뮤니티 · 외부 결제와 배송 없음')
for (const [actor, url] of Object.entries(app.urls))
  console.log(actor, url + '/shop', url + '/live', url + '/feed')
console.log('Go REST', app.api.url + '/health', '· DB', file)
for (const event of ['SIGINT', 'SIGTERM']) process.once(event, app.close)
await app.api.done
await app.close()
