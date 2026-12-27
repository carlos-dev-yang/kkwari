import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { compile } from './compile.mjs'
import { root } from '../node/paths.mjs'

const skip = process.argv.includes('--native-only')
const pkg = skip
  ? undefined
  : JSON.parse(execFileSync(root + 'kkwari', ['pack', 'gallery'], { encoding: 'utf8' }))
compile()
const { startGallery } = await import('../server/gallery/site.mjs')
const { startGo } = await import('../server/folio/go.mjs')
const { startFolio } = await import('../server/folio/site.mjs')
const file = resolve(process.env.KKWARI_GALLERY_DB ?? '.relay/gallery/store.json')
const base = Number(process.env.KKWARI_GALLERY_PORT ?? 4510)
if (!Number.isInteger(base) || base < 1024 || base > 65510)
  throw Error('Expected a base port between 1024 and 65510')
const api = await startGo({ port: base + 9, file, gallery: true })
let app, folio, closing
const stop = () =>
  (closing ??= (async () => {
    await Promise.allSettled([app?.close(), folio?.close()])
    await api.close()
  })())
try {
  app = await startGallery({ api, base, pkg })
  folio = await startFolio({ api, base: base + 10 })
  console.log('Folio · 실시간 투표와 진행실')
  for (const [actor, url] of Object.entries(app.urls)) {
    const path = actor === 'curator' ? '/host' : actor === 'wall' ? '/wall' : '/vote'
    console.log(actor, url + path)
  }
  if (pkg) console.log('Worker · Wasm', app.urls.wall + '/wall?engine=worker')
  console.log('Go service', api.url + '/health', '· DB', file + '.gallery')
  for (const [actor, url] of Object.entries(folio.urls))
    console.log(
      actor,
      url + '/room',
      url + '/shop?transport=ws',
      url + '/live?transport=sse',
      url + '/feed?transport=ws',
    )
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, stop)
  await api.done
} finally {
  await stop()
}
