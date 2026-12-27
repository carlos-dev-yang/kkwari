import { active, manifest } from '../../node/cores.mjs'
import { createHost, KkwariError } from '../../runtime/host.mjs'
import { openController } from '../../runtime/bind.mjs'
import { synchronize } from '../../runtime/session.mjs'
import { gallerySource } from './source.mjs'

const binding = Object.freeze({ open: 'gallery.read', refresh: 'gallery.read', stableBy: 'turn' })

export async function openGallery({
  pool,
  api,
  actor,
  target = 'native',
  transport = 'ws',
  trace,
  signal,
  intercept,
}) {
  if (!api.galleryKeys || !Object.hasOwn(api.galleryKeys, actor)) throw new KkwariError('FORBIDDEN')
  const grants = ['audience', ...(actor === 'wall' ? [] : [actor === 'curator' ? 'curator' : 'voter'])]
  const core = pool.create(target)
  let source
  try {
    source = await gallerySource({ api, actor, transport, signal, trace, intercept, decode: core.decode })
    const owner = await openController(
      createHost({
        core,
        perform: source.perform,
        observe: trace
          ? (_, frame) =>
              trace({
                type: 'rust',
                actor,
                target,
                phase: frame.view.phase,
                action: frame.effect?.action,
                sequence: frame.view.rows[0]?.sequence,
                revision: frame.view.stamp.revision,
                code: frame.view.code,
              })
          : undefined,
      }),
      manifest,
      { module: 'gallery', grants, scope: 'review', profile: active, signal },
    )
    const session = await synchronize(owner, binding, { follow: source.follow })
    return {
      controller: session.controller,
      observe: session.observe,
      close: session.close,
      disconnect: source.disconnect,
    }
  } catch (e) {
    source?.close('CLOSED')
    await core.close()
    throw e
  }
}
