// Own a set of independent controllers once, outside component lifetimes.
// An opener receives the app's abort signal. A late opener must close, too.
import { deferred } from './operation.mjs'
import { compose, taskGroup } from './controller.mjs'
import { KkwariError } from './host.mjs'
export async function openApp(openers, { signal, onObservers } = {}) {
  if (signal?.aborted) throw new KkwariError('CLOSED')
  const entries = Object.entries(openers)
  if (!entries.length || entries.some(([, open]) => typeof open !== 'function'))
    throw new KkwariError('INVALID_INPUT')
  const life = new AbortController(),
    owners = new Set(),
    tasks = taskGroup(life.signal, shutdown),
    cancel = deferred()
  let app, closing
  const dispose = async (owner) => owner.close()
  function close() {
    return shutdown('CLOSED')
  }
  function shutdown(code) {
    if (closing) return closing
    const done = deferred()
    closing = done.promise
    signal?.removeEventListener('abort', close)
    // No user code between clearing the app and retiring all its tasks.
    // Abort, close and terminal observers may all reenter this owner.
    function release() {
      const announce = tasks.retire(code)
      life.abort(code)
      cancel.reject(new KkwariError(code))
      Promise.allSettled([...owners].map(dispose)).then(() => done.resolve())
      owners.clear()
      announce()
    }
    if (app) app.close(code, release)
    else release()
    return closing
  }
  signal?.addEventListener('abort', close, { once: true })
  try {
    const clients = entries.map(async ([key, open]) => {
      if (life.signal.aborted) throw new KkwariError(life.signal.reason)
      const result = open(life.signal)
      const owner = typeof result?.then === 'function' ? await result : result
      // Do not take disposal rights until this task has been admitted.
      // This also protects the original owner from a late duplicate.
      const reason = tasks.claim(owner?.controller)
      if (life.signal.aborted) {
        await dispose(owner)
        throw new KkwariError(life.signal.reason)
      }
      owners.add(owner)
      if (typeof owner?.controller?.send !== 'function' || typeof owner?.close !== 'function')
        throw new KkwariError('INVALID_INPUT')
      if (reason) shutdown(reason)
      return [key, owner.controller]
    })
    const active = await Promise.race([Promise.all(clients), cancel.promise])
    if (life.signal.aborted) throw new KkwariError(life.signal.reason)
    // This owner represents one authorized app. Losing one grant invalidates
    // the whole document, including other tasks and their in-flight displays.
    app = compose(Object.fromEntries(active), onObservers, shutdown, life.signal)
    return Object.freeze({ controller: app.controller, close })
  } catch (e) {
    await close()
    throw e
  }
}
