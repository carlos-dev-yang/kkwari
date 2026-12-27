import { createHost, httpEffects } from '../runtime/host.mjs'
import { wasmCore } from '../runtime/wasm.mjs'
import { record } from '../runtime/trace.mjs'

let host
let core
let settings
self.onmessage = async ({ data }) => {
  try {
    if (!host) {
      const module = await WebAssembly.compileStreaming(fetch(new URL('../engine.wasm', import.meta.url)))
      core = wasmCore(module)
      host = createHost({
        core,
        perform: httpEffects('/api/effect', { token: data.token }, () => settings),
        observe: (event, frame) => self.postMessage({ view: frame.view, entry: record(event, frame) }),
      })
    }
    settings = core.decode('settings', JSON.stringify(data.settings))
    await host.send(data.event, () => {})
    self.postMessage({ done: true })
  } catch (e) {
    self.postMessage({ error: e.code || 'ENGINE_UNAVAILABLE', diagnostic: e.diagnostic })
  }
}
