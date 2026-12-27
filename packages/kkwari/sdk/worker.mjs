import { openController } from './runtime/bind.mjs'
import { createHost, KkwariError, readObservation } from './runtime/host.mjs'
import { joinSignals } from './runtime/operation.mjs'
import { serveStream } from './runtime/publisher.mjs'
import { wasmCore } from './runtime/wasm.mjs'
import binding from './binding.mjs'
import { effectPost, readOptions } from './options.mjs'

const life = new AbortController()
const streams = new Map()
const ready = () => !life.signal.aborted
function stop(code, module) {
  if (!ready()) return
  // One loss of authority ends all effects before any further delivery.
  life.abort(code)
  for (const stream of streams.values()) stream.end(code)
  streams.clear()
  self.postMessage({ code, module })
  self.close()
}

async function compile(expected) {
  if (!expected || expected !== binding.wasmSha256) throw new KkwariError('INCOMPATIBLE')
  const response = await fetch(new URL('./engine.wasm', import.meta.url), {
    mode: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
    signal: life.signal,
  })
  if (!response.ok) throw new KkwariError('WASM_UNAVAILABLE')
  const bytes = await response.arrayBuffer()
  // A mixed deployment can have a matching wire ID but different rules.
  // This checks consistency with this build, not authority or authenticity.
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  if (Array.from(digest, (n) => n.toString(16).padStart(2, '0')).join('') !== expected)
    throw new KkwariError('INCOMPATIBLE')
  return WebAssembly.compile(bytes)
}

async function request(module, core, endpoint, effect, signal, loaders) {
  const route = binding.reads?.[effect.action]
  if (!ready() || (!route && (!endpoint || !binding.external))) throw new KkwariError('CLOSED')
  const deadline = joinSignals(life.signal, signal, AbortSignal.timeout(5000))
  try {
    const get = route && await loaders.reads()
    const response = route
      ? await get.request(route, module, effect.input, deadline.signal)
      : await fetch(endpoint, effectPost(effect, deadline.signal))
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) stop('FORBIDDEN', module)
      response.body?.cancel().catch(() => {})
      throw new KkwariError('TRANSPORT')
    }
    // Preserve duplicate keys and integer spellings for the Rust decoder.
    const bytes = await readObservation(response)
    if (!route) return bytes
    return response.status === 200
      ? get.observation(route, core, binding.profile.api, bytes)
      : { kind: 'failure', code: 'INVALID_RESPONSE' }
  } finally {
    deadline.dispose()
  }
}

async function start(data, loaders) {
  if (!!binding.host !== !!loaders.session || !!binding.reads !== !!loaders.reads)
    throw new KkwariError('INCOMPATIBLE')
  // Confirm the complete build before using any configured service route.
  // The separate byte check below still covers the actual Wasm response.
  const configured = binding.host || binding.reads
  if (configured && (
    typeof binding.buildId !== 'string' || !/^[0-9a-f]{64}$/.test(binding.buildId) ||
    data?.buildId !== binding.buildId || Object.hasOwn(data, 'wasmSha256')
  )) throw new KkwariError('INCOMPATIBLE')
  if (
    !globalThis.crypto?.subtle ||
    !globalThis.crypto.randomUUID ||
    !globalThis.WebAssembly?.compile ||
    typeof AbortSignal.timeout !== 'function'
  )
    throw new KkwariError('UNSUPPORTED_WORKER')
  const { endpoint, lang } = readOptions(data?.options)
  const compiled = await compile(configured ? binding.wasmSha256 : data?.wasmSha256)
  if (!ready()) return
  // Each task has its own mailbox, memory and outstanding ticket.
  const tasks = binding.modules.map((module) => ({ module, core: wasmCore(compiled) }))
  function bind({ module, core }, { scope = 'public', grants = [], perform } = {}) {
    const host = createHost({
      core,
      perform: perform ?? ((effect, signal) => request(module, core, endpoint, effect, signal, loaders)),
    })
    return openController(host, binding, {
      module,
      profile: binding.profile,
      lang,
      scope,
      grants,
      signal: life.signal,
    })
  }
  // Coalesce startup transitions into the same message as the public name.
  // Later link changes never share a stream sequence or a command receipt.
  let connection, published = false
  function onConnection(next) {
    if (!ready()) return
    connection = next
    if (published) self.postMessage({ connection })
  }
  async function openHosted() {
    const { openSession } = await loaders.session()
    return openSession({ binding, tasks, bind, signal: life.signal, stop, onConnection })
  }
  // Anonymous builds omit the host module and all external stream clients.
  const { owners, actor } = binding.host
    ? await openHosted()
    : { owners: await Promise.all(tasks.map((task) => bind(task))) }
  if (!ready()) return
  for (const [i, { module, core }] of tasks.entries()) {
    const stream = serveStream({
      id: crypto.randomUUID(),
      owner: owners[i],
      decode: core.decode,
      authorized: ready,
      drop: (code) => stop(code, module),
      frames: {
        ready,
        start() {},
        end() {},
        write: (packet) => self.postMessage({ module, packet }),
      },
    })
    streams.set(module, stream)
  }
  // Publish only after the entire app has bound and completed its opening reads.
  self.onmessage = ({ data }) => {
    const stream = streams.get(data?.module)
    if (!stream || typeof data.bytes !== 'string') return stop('INVALID_INPUT')
    // Each stream serializes its own commands. A slow service does not
    // occupy a shared command queue or block local tasks.
    stream.command(data.bytes).catch(() => stop('WORKER_FAILED'))
  }
  // Only this public name crosses with the views it actually authorized.
  if (binding.host) {
    self.postMessage(connection ? { actor, connection } : { actor })
    published = true
  }
  for (const stream of streams.values()) stream.start()
}

// The packager binds only the optional modules present in this build.
// A message from a page can never choose a URL or supply a module loader.
export function installWorker(loaders) {
  self.onmessageerror = () => stop('INVALID_INPUT')
  self.onmessage = ({ data }) => {
    self.onmessage = () => stop('INVALID_INPUT')
    start(data, loaders).catch((error) => stop(error instanceof KkwariError ? error.code : 'WASM_UNAVAILABLE'))
  }
}
