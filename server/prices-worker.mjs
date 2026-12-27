import { startCatalogue } from './catalogue.mjs'
process.once('message', async (options) => {
  const service = await startCatalogue(options)
  if (!process.connected) return service.close()
  process.once('disconnect', () => service.close())
  process.send(service.connection)
})
