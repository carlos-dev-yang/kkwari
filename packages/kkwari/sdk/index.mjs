import { timedRealtime } from './adapters/realtime.mjs'
import { openApp } from './runtime/app.mjs'
import * as controllers from './runtime/controller.mjs'
import { KkwariError } from './runtime/host.mjs'
import binding from './binding.mjs'
import { readOptions, sessionName } from './options.mjs'
import { pageTimers } from './page.mjs'
import { workflows } from './flows.mjs'

export { KkwariError }

// Different import URLs still belong to one document. Keep only an immutable
// marker here, never a Worker, credential, route or mutable session object.
const claimed = Symbol.for('kkwari.document.owner')
const modules = [...binding.modules]
// Routes can change without changing the Rust binary. Omitting
// the legacy digest also keeps an older Worker from accepting that startup.
const hosted = !!binding.host
const build = hosted || binding.reads ? { buildId: binding.buildId } : { wasmSha256: binding.wasmSha256 }
const followed = modules.filter((name) => binding.host?.modules?.[name]?.follow)

function validConnection(value) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === followed.length &&
    followed.every((key) => Object.hasOwn(value, key) && ['online', 'delayed', 'reconnecting'].includes(value[key]))
}

export async function startKkwari(input = {}) {
  const doc = globalThis.document
  const view = doc?.defaultView
  if (!view || typeof Worker !== 'function' || typeof String.prototype.isWellFormed !== 'function')
    throw new KkwariError('UNSUPPORTED_DOCUMENT')
  const options = readOptions(input)
  if (followed.length && typeof controllers.connectionState !== 'function') throw new KkwariError('INCOMPATIBLE')
  if (Object.hasOwn(doc, claimed)) throw new KkwariError('DUPLICATE_OWNER')
  Object.defineProperty(doc, claimed, { value: true })
  let worker
  try {
    worker = new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module', name: 'kkwari' })
  } catch {
    throw new KkwariError('WORKER_FAILED')
  }

  const links = new Map()
  const flows = workflows(binding)
  const timers = pageTimers(view, close)
  let app, stopped, actor, group, connection
  function close() {
    return stop('CLOSED')
  }
  function stop(code, module) {
    if (stopped) return app?.close()
    stopped = code
    actor = undefined
    const announce = connection?.retire()
    timers.dispose()
    worker.onmessage = worker.onerror = worker.onmessageerror = null
    // Let the denying task retire the entire openApp group synchronously,
    // before a cleanup observer can read or submit a sibling's previous view.
    if (code === 'FORBIDDEN' || code === 'EXPIRED')
      (links.get(module) ?? links.values().next().value)?.disconnect(code)
    const done = app?.close()
    for (const link of links.values()) link.disconnect(code)
    links.clear()
    worker.terminate()
    announce?.()
    return done
  }
  function open(module, signal) {
    if (!group) {
      // A terminal frame can retire the group from inside a link. Clear
      // the name before any link cleanup or controller notification.
      group = signal
      group.addEventListener('abort', () => {
        if (!stopped) stop(group.reason)
      }, { once: true })
    }
    return timedRealtime(
      {
        signal,
        retries: 0,
        connect(link) {
          links.set(module, link)
          link.signal.addEventListener('abort', () => links.delete(module), { once: true })
          return (bytes) => worker.postMessage({ module, bytes })
        },
        trace(event) {
          if (event.kind === 'end' && !signal.aborted) stop(event.code, module)
        },
      },
      timers,
    ).then((owner) => flows.track(module, owner, signal))
  }
  worker.onerror = worker.onmessageerror = (event) => {
    event.preventDefault()
    stop('WORKER_FAILED')
  }
  worker.onmessage = ({ data }) => {
    if (stopped) return
    if (data?.code) return stop(data.code, data.module)
    if (data && Object.hasOwn(data, 'actor')) {
      if (!hosted || actor !== undefined || !sessionName(data.actor) ||
          Object.keys(data).length !== (followed.length ? 2 : 1))
        return stop('INVALID_RESPONSE')
      if (followed.length) {
        if (!Object.hasOwn(data, 'connection') || !validConnection(data.connection)) return stop('INVALID_RESPONSE')
        connection = controllers.connectionState(data.connection)
      }
      actor = data.actor
      return
    }
    if (hosted && actor === undefined) return stop('INVALID_RESPONSE')
    if (data && Object.hasOwn(data, 'connection')) {
      if (!connection || Object.keys(data).length !== 1 || !validConnection(data.connection))
        return stop('INVALID_RESPONSE')
      return connection.update(data.connection)
    }
    const link = links.get(data?.module)
    if (!link) return stop('INVALID_RESPONSE')
    link.packet(data.packet)
  }
  try {
    const opening = openApp(Object.fromEntries(modules.map((name) => [name, (signal) => open(name, signal)])))
    try {
      worker.postMessage({ options, ...build })
    } catch {
      stop('WORKER_FAILED')
    }
    app = await opening
    if (stopped) {
      await app.close()
      throw new KkwariError(stopped)
    }
    const result = { controller: app.controller, close, ...flows.expose(app.controller, group) }
    if (hosted) Object.defineProperty(result, 'actor', { enumerable: true, get: () => actor })
    if (connection) result.connection = connection.reader
    return Object.freeze(result)
  } catch (error) {
    stop(error instanceof KkwariError ? error.code : 'WORKER_FAILED')
    throw new KkwariError(stopped)
  }
}
