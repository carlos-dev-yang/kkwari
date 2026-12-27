// Public composition root for an independently authored screen. The default
// application and this entry import exactly the same browser module instance.
import { guidance, launch, openApp, openTask, openGallery } from './browser.mjs'
import { screens } from './contracts.mts'
import { openRoom } from './room-tasks.mts'
import { disposePage, onLeave } from '../adapters/page.mjs'
import { KkwariError } from '../runtime/host.mjs'
export { guidance, KkwariError, KkwariError as RelayError, startKkwari as startRelay }
export { readers } from './readers.mts'
export { confirmed } from '../adapters/recovery.mjs'

// The built-in performance recorder also receives resource timing and
// response metadata. A screen gets the same fields for cache hits and fetches.
function diagnostic(event) {
  if (event.type !== 'compile') return event
  const { type, tab, id, source, readyMs, wire, decoded } = event
  return { type, tab, id, source, readyMs, wire, decoded }
}

// Do not run a getter that can start another screen before launch claims
// the document. Only explicitly supplied data properties configure the SDK.
function startOptions(options) {
  if (!options || typeof options !== 'object') return
  const values = Object.create(null)
  try {
    if (Array.isArray(options) || ![Object.prototype, null].includes(Object.getPrototypeOf(options))) return
    for (const key of Reflect.ownKeys(options)) {
      if (key !== 'transport' && key !== 'observe') return
      const field = Object.getOwnPropertyDescriptor(options, key)
      if (!field || !Object.hasOwn(field, 'value')) return
      values[key] = field.value
    }
  } catch {
    return
  }
  return values
}

export async function startKkwari(screen, options = {}) {
  if (typeof screen !== 'string' || (screen !== 'room' && !Object.hasOwn(screens, screen)))
    throw new KkwariError('INVALID_INPUT')
  const values = startOptions(options)
  if (!values) throw new KkwariError('INVALID_INPUT')
  const { transport = 'ws', observe } = values
  if (!['ws', 'sse'].includes(transport) || (observe !== undefined && typeof observe !== 'function'))
    throw new KkwariError('INVALID_INPUT')
  // Launch owns the document. A failed second launch must never close it.
  await launch(screen, (event) => {
    if (!observe) return
    try {
      Promise.resolve(observe(diagnostic(event))).catch(() => console.error('kkwari observer failed'))
    } catch {
      console.error('kkwari observer failed')
    }
  })
  try {
    const open = screens[screen]?.module === 'gallery' ? openGallery : openTask
    const owner = screen === 'room'
      ? await openRoom(() => transport, {})
      : await openApp({ [screen]: (signal) => open({ base: '/' + screen, transport, signal }) })
    onLeave(owner.close)
    return Object.freeze({
      controller: owner.controller,
      close() {
        disposePage()
        return owner.close()
      },
    })
  } catch (e) {
    disposePage()
    throw e
  }
}
