// Bind an approved public-read API here. Credentials stay in the host. No
// page, model, browser header or user prompt chooses an API endpoint.
import { spawnCatalogue, startCatalogue } from './catalogue.mjs'
import { originOf, fail } from '../publication/core.mjs'
import { reader } from '../publication/source.mjs'
import { site } from '../publication/site.mjs'
import { listen } from '../publication/http.mjs'
import { decodeInput } from '../publication/input.mjs'

export async function connectPublic(
  plan,
  { endpoint, key, database, target = 'native', wasmModule, verify = false } = {},
) {
  const external = endpoint !== undefined || key !== undefined
  if (external && (!endpoint || !key || database)) fail('INVALID_PUBLIC_CONNECTION')
  if (verify && (external || database)) fail('ISOLATED_CHECK_REQUIRED')
  // Keep the real HTTP and Rust boundaries in quick checks. Only the
  // additional Node process for the reference service can be omitted.
  const open = verify ? startCatalogue : spawnCatalogue
  const local = external
    ? null
    : await open({ scope: 'public', ...(database ? { file: database, readOnly: true } : {}) })
  try {
    const connection = local?.connection ?? { scope: 'public', url: endpoint, key }
    const source = reader(plan, connection, target, wasmModule)
    return {
      source,
      async build(origin, mode = 'static', only) {
        const host = new URL(originOf(origin)).hostname
        if (
          !external &&
          !['localhost', '127.0.0.1', '[::1]'].includes(host) &&
          !/\.(?:example|test|invalid)$/.test(host)
        )
          fail(
            'DEMO_ORIGIN_REQUIRED',
            '$.origin',
            'loopback, .test or .example, or configure a public read endpoint',
          )
        return site(plan, source, { origin, mode, demo: !external, only })
      },
      async close() {
        source.close()
        await local?.close()
      },
    }
  } catch (e) {
    await local?.close()
    throw e
  }
}
export async function servePublic(plan, { port = 4180, origin, mode = 'hybrid', ...options } = {}) {
  const connection = await connectPublic(plan, options)
  try {
    const app = await listen((local) => connection.build(origin ?? local, mode), { port, decodeInput })
    if (mode === 'static') await connection.close()
    return {
      url: app.url,
      async close() {
        await app.close()
        if (mode !== 'static') await connection.close()
      },
    }
  } catch (e) {
    await connection.close()
    throw e
  }
}
