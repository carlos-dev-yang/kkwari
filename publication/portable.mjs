// Copy the whole release to a machine with Node. No node_modules, Wasm,
// Rust compiler, credentials, catalogue, lab or DB is used by this entry.
import { basename, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { listen } from './http.mjs'
import { loadRelease, currentRelease } from './release.mjs'
const dir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const location = process.argv[2]
const app = await listen(
  () => (location ? currentRelease(resolve(location)) : loadRelease(dir, basename(dir))),
  {
    port: Number(process.env.PORT ?? 4181),
  },
)
console.log('kkwari static  ' + app.url)
if (location)
  process.on('SIGHUP', async () => {
    try {
      console.log('kkwari release ' + (await app.reload()))
    } catch (e) {
      console.error('kkwari release unchanged · ' + (e.code ?? 'RELOAD_FAILED'))
    }
  })
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => app.close())
