// Only verified publication bytes can supply editorial metadata. Refresh and
// invalidation belong to the host; the reader receives only the controller.
import { openDocument } from './document.mjs'
import { channel, viewProtocol } from '../runtime/controller.mjs'

export async function openPublished(url, options) {
  const source = await openDocument(url, options)
  const present = () => {
    const doc = source.getSnapshot()
    const { columns, rows, revision, lang, ...page } = doc
    return { protocol: viewProtocol, revision, lang, columns, rows, busy: false, actions: [], page }
  }
  const { controller, update, observe, end } = channel(present())
  const close = () => {
    source.close()
    end()
    options?.signal?.removeEventListener('abort', close)
  }
  options?.signal?.addEventListener('abort', close, { once: true })
  if (options?.signal?.aborted) close()
  let active,
    dirty = false
  function refresh() {
    // Simultaneous manual refreshes share the read. A later commit arriving
    // during that read requires another read, even when the first one failed.
    if (!active)
      active = (async () => {
        try {
          do {
            dirty = false
            try {
              await source.refresh()
            } catch (e) {
              if (!dirty) throw e
            }
          } while (dirty)
          if (source.getSnapshot().revision !== controller.getSnapshot().revision) update(present())
          return controller.getSnapshot()
        } finally {
          active = undefined
        }
      })()
    return active
  }
  return {
    controller,
    observe,
    close,
    refresh,
    invalidate() {
      dirty = true
      return refresh()
    },
  }
}
