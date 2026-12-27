// Retained exclusively for the previous integration harness. The static
// client build neither resolves nor ships this file.
import { recoveryFor, trackReceipts } from '../adapters/recovery.mjs'
import { openBrowserView } from '../adapters/view-events.mjs'
import { openApp, openStream, openWorkerStream } from '/assets/kkwari.mjs'
export { openApp }
export const direct = false
export const guidance = recoveryFor(['market.status', 'social.status', 'gallery.status', 'gallery.audit'])
export const openTask = async (options) =>
  trackReceipts(
    await (options.transport === 'legacy' ? openBrowserView(options) : openStream(options)),
    guidance,
    options.signal,
  )
export const openGallery = (options, worker) =>
  worker ? openWorkerStream({ ...options, entry: '/assets/gallery-worker.js' }) : openStream(options)
