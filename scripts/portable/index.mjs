// Public client for a single workflow. No dependency on the demo service.
// All business decisions, including a status lookup after uncertain writes,
// are made by the isolated Rust instance.
import { connect } from './client.mjs'
import { openController } from './bind.mjs'
import { createHost, KkwariError, httpEffects } from './host.mjs'
import binding from './binding.mjs'
export { httpEffects }
export { externalStore } from './store.mjs'
export { openApp } from './app.mjs'
export const moduleName = binding.id
export const version = binding.version

function background() {
  const worker = new Worker(new URL('./worker.mjs', import.meta.url), {
    type: 'module',
    name: 'kkwari-' + binding.id,
  })
  let pending
  let stopped
  function stop(code) {
    stopped ??= new KkwariError(code)
    worker.terminate()
    pending?.reject(stopped)
    pending = undefined
  }
  worker.onerror = worker.onmessageerror = () => stop('WORKER_FAILED')
  worker.onmessage = ({ data }) => {
    if (!pending) return
    const { resolve, reject } = pending
    pending = undefined
    if (data.error) reject(Object.assign(new KkwariError(data.error), { diagnostic: data.diagnostic }))
    else resolve(data.result)
  }
  const request = (method, args) =>
    new Promise((resolve, reject) => {
      if (stopped) return reject(stopped)
      if (pending) return reject(new KkwariError('BUSY'))
      worker.postMessage({ method, args })
      pending = { resolve, reject }
    })
  return {
    exchange: (event) => request('exchange', [event]),
    decode: (...args) => request('decode', args),
    close: () => stop('CLOSED'),
  }
}

async function hostFor(perform, module) {
  if (binding.external && typeof perform !== 'function') throw new KkwariError('SERVICE_REQUIRED')
  const core = module ? (await import('./wasm.mjs')).wasmCore(module) : background()
  return createHost({ core, perform })
}

// Use only values the local process may already see. A local grant is not a
// credential. The service must verify authority regardless of its caller.
export async function openView({
  scope = 'public',
  grants = [],
  lang = 'ko',
  perform,
  profile = binding.profile,
  module,
  signal,
} = {}) {
  return openController(await hostFor(perform, module), binding, {
    module: binding.id,
    grants,
    scope,
    profile,
    lang,
    signal,
  })
}

// Compatibility entry for a trusted, unprojected client.
export async function open({ scope = 'public', perform, profile = binding.profile, module } = {}) {
  const host = await hostFor(perform, module)
  return connect(host, { scope, profile, wireId: binding.wireId })
}
