// One dedicated Worker per application. One MessagePort per task. All
// controller packets on those ports stay inside this tab, including writes.
import { loadModule } from './modules.mjs'
import { readSession, session, verifyIdentity } from './session.mjs'
import { browserIO } from './io.mjs'
import bundles from 'kkwari:modules'
import { wasmCore } from '../runtime/wasm.mjs'
import { KkwariError } from '../runtime/host.mjs'
import { serveStream } from '../runtime/publisher.mjs'
import { application, registryFor, slotsFor, tasks } from './engine.mjs'
import { checkTransport, checkWorker } from './startup.mjs'
import { historyReader, serveQuery } from './query-worker.mjs'

let tab
const instances = new Map()
const compiled = new Map()
const notify = (event) => self.postMessage({ ...event, tab })
const io = browserIO({ origin: location.origin, notify })
const codeOf = (e) => (e instanceof KkwariError ? e.code : 'WORKER_FAILED')
async function compile(id, signal) {
  if (!compiled.has(id)) {
    compiled.set(
      id,
      loadModule({ id, ...bundles[id] }, notify, signal).catch((e) => {
        compiled.delete(id)
        throw e
      }),
    )
  }
  return compiled.get(id)
}

const prepared = new Map()
let open, identity, permitted, registry
function instantiate(id, module) {
  const t = performance.now()
  const core = wasmCore(module)
  notify({ type: 'instance', id, initMs: performance.now() - t })
  return core
}
async function authorize(signal) {
  const raw = await readSession(io, signal)
  signal.throwIfAborted()
  const current = [...instances.values()].find((job) => job.core)
  if (!current) throw new KkwariError('CLOSED')
  const next = session(current.core, raw, location.origin, registry)
  verifyIdentity(identity, next.identity)
}
function revoke() {
  if (!open) return
  open = undefined
  notify({ type: 'error', code: 'FORBIDDEN' })
  for (const session of [...instances.values()]) session.end('FORBIDDEN')
}
async function attach({ key, transport }, port) {
  const id = tasks[key]
  if (!port) return
  if (!open || !permitted.has(key)) {
    port.postMessage({ failure: 'FORBIDDEN' })
    return port.close()
  }
  if (instances.has(id)) {
    port.postMessage({ failure: 'BUSY' })
    port.close()
    return
  }
  const life = new AbortController()
  let owner, stream, core
  function end(code) {
    if (life.signal.aborted) return
    instances.delete(id)
    if (stream) stream.end(code)
    else port.postMessage({ failure: code })
    // Pending private reads must distinguish revoked access from a close.
    life.abort(job.history && code === 'FORBIDDEN' ? code : undefined)
    port.close()
    if (owner) owner.close().catch(() => {})
    else core?.close()
  }
  const stop = (code) => (code === 'FORBIDDEN' ? revoke() : end(code))
  const job = { end }
  instances.set(id, job)
  let input
  port.onmessage = ({ data }) => {
    if (data === null) return end('CLOSED')
    if (typeof data !== 'string' || !input) return end('INVALID_INPUT')
    input(data)
  }
  port.onmessageerror = () => end('INVALID_RESPONSE')
  try {
    checkTransport(transport)
    const m = await compile(id)
    if (life.signal.aborted) return
    core = prepared.get(id) ?? instantiate(id, m)
    prepared.delete(id)
    job.core = core
    owner = await open({ key, transport, core, binding: bundles[id].binding, signal: life.signal, stop })
    if (life.signal.aborted) return await owner.close()
    job.switchTransport = owner.switchTransport
    if (key === 'shop')
      job.history = historyReader({ core, origin: location.origin, request: io.request, signal: life.signal, stop })
    stream = serveStream({
      id: crypto.randomUUID(),
      owner,
      decode: core.decode,
      authorized: () => !life.signal.aborted,
      drop: stop,
      frames: {
        start() {},
        end() {},
        ready: () => !life.signal.aborted,
        write: (raw) => port.postMessage(raw),
        onIntent: (read) => {
          input = read
        },
      },
    })
    stream.start()
  } catch (e) {
    stop(codeOf(e))
  }
}
async function control({ key, transport, ...extra }, port) {
  if (!port) return
  try {
    if (Object.keys(extra).length !== 1 || !['ws', 'sse'].includes(transport))
      throw new KkwariError('INVALID_INPUT')
    const job = permitted.has(key) && instances.get(tasks[key])
    if (!open || !job?.switchTransport) throw new KkwariError('NOT_ALLOWED')
    checkTransport(transport)
    await job.switchTransport(transport)
    port.postMessage('OK')
  } catch (e) {
    port.postMessage(codeOf(e))
  } finally {
    port.close()
  }
}
async function boot(screen) {
  checkWorker()
  tab = crypto.randomUUID()
  const keys = slotsFor(screen)
  registry = registryFor(bundles)
  permitted = new Set(keys)
  // Decode the identity with a real task instance, then hand that same
  // instance to its owner. No additional boot engine or fallback decoder.
  const ids = keys.map((k) => tasks[k])
  const startup = new AbortController()
  const pending = [readSession(io, startup.signal), ...ids.map((id) => compile(id, startup.signal))]
  const [raw, ...modules] = await Promise.all(pending).catch(async (error) => {
    // Abort every sibling request, then leave the bounded cache lookup
    // before handing termination to the document. No new traffic on error.
    startup.abort()
    await Promise.allSettled(pending)
    throw error
  })
  const core = instantiate(ids[0], modules[0])
  prepared.set(ids[0], core)
  const info = session(core, raw, location.origin, registry)
  identity = info.identity
  if (!ids.every((id) => Object.hasOwn(identity.permissions, id))) throw new KkwariError('FORBIDDEN')
  open = application({ origin: location.origin, identity, authorize, notify, io })
  self.onmessage = ({ data, ports }) => {
    if (data?.type === 'relay.query/1') {
      if (ports.length > 1) {
        for (const port of ports) port.close()
        return
      }
      return serveQuery(data, ports[0], open && instances.get(tasks.shop)?.history)
    }
    const callback = data?.type === 'relay.link/1' ? control : attach
    callback(data, ports[0]).catch(() => ports[0]?.close())
  }
  notify({ type: 'ready', identity: info.display, release: KKWARI_CLIENT_RELEASE })
}
self.onmessage = ({ data }) => {
  self.onmessage = null
  if (data?.release !== KKWARI_CLIENT_RELEASE) return notify({ type: 'error', code: 'VERSION_MISMATCH' })
  boot(data?.screen).catch((e) => notify({ type: 'error', code: codeOf(e) }))
}
