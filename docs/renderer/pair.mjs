// Two ordinary Folio hosts share a real Go instance. Only the three UI
// entry points and a stylesheet are replaced in a disposable checkout.
import { symlinkSync, readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { root } from '../../node/paths.mjs'
import { startFolio } from '../../server/folio/site.mjs'
import { disposable } from '../../scripts/disposable.mjs'

export async function pair({ interactive = false, live = false, target = 'native', intercept, trace } = {}) {
  const copy = disposable()
  const storage = mkdtempSync(join(tmpdir(), 'folio-renderer-'))
  const file = live
    ? resolve(process.env.FOLIO_DB ?? '.relay/folio/store.json')
    : join(storage, 'example.json')
  let original, alternate
  const close = async () => {
    try {
      await alternate?.close()
    } finally {
      try {
        await original?.close()
      } finally {
        rmSync(storage, { recursive: true, force: true })
        copy.close()
      }
    }
  }
  try {
    for (const name of ['target', 'dist']) symlinkSync(join(root, name), join(copy.dir, name), 'dir')
    const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8')
    copy.write('examples/folio/alternate.jsx', read('alternate.jsx'))
    copy.write('examples/folio/base.css', read('alternate.css'))
    for (const key of ['shop', 'feed', 'live']) {
      copy.write('examples/folio/' + key + '.jsx', "import './alternate.jsx'\n")
      copy.write('examples/folio/' + key + '.css', '')
    }
    const sibling = await import(join(copy.dir, 'server/folio/site.mjs'))
    original = await startFolio({
      base: live ? 4310 : interactive ? 4430 : 0,
      port: live ? 4319 : interactive ? 4439 : 0,
      file,
      delivery: live
        ? { freeFromKrw: process.env.FOLIO_FREE_FROM_KRW, feeKrw: process.env.FOLIO_FEE_KRW }
        : undefined,
    })
    alternate = await sibling.startFolio({
      base: interactive || live ? 4440 : 0,
      api: original.api,
      target,
      intercept,
      trace,
    })
    let closing
    return {
      original: original.urls,
      alternate: alternate.urls,
      file,
      close: () => (closing ??= close()),
      done: original.api.done,
    }
  } catch (e) {
    await close()
    throw e
  }
}
