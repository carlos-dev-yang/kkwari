import { wasmCore } from './wasm.mjs'
let core
async function load() {
  const res = await fetch(new URL('./engine.wasm', import.meta.url))
  if (!res.ok) throw new Error('ENGINE_UNAVAILABLE')
  const module =
    res.headers.get('content-type') === 'application/wasm'
      ? await WebAssembly.compileStreaming(res)
      : await WebAssembly.compile(await res.arrayBuffer())
  return wasmCore(module)
}
self.onmessage = async ({ data: { method, args } }) => {
  try {
    core ??= await load()
    if (!['exchange', 'decode'].includes(method)) throw new Error('UNKNOWN_METHOD')
    self.postMessage({ result: core[method](...args) })
  } catch (error) {
    self.postMessage({ error: error.code ?? 'ENGINE_UNAVAILABLE', diagnostic: error.diagnostic })
  }
}
