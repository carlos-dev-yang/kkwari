import { mkdirSync } from 'node:fs'
import { start } from './main.mjs'
import { spawnCatalogue } from './catalogue.mjs'
import { root } from '../node/paths.mjs'

mkdirSync(root + '.relay', { recursive: true })
const service = await spawnCatalogue({
  file: root + '.relay/studio.sqlite',
  scope: process.env.KKWARI_STUDIO_SCOPE ?? 'review',
})
try {
  const app = await start(Number(process.env.PORT ?? 4173), { studio: service.connection })
  console.log('kkwari Studio  ' + app.url + '/studio')
  console.log('kkwari Engine Lab  ' + app.url)
  let closing = false
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.once(signal, async () => {
      if (closing) return
      closing = true
      await app.close()
      await service.close()
    })
} catch (e) {
  await service.close()
  throw e
}
