import { createHost, httpEffects } from '../runtime/host.mjs'
import { wasmCore } from '../runtime/wasm.mjs'
import { publicView } from '../runtime/tools.mjs'

let host
async function start({ token, outputSchema }) {
  const module = await WebAssembly.compileStreaming(fetch(new URL('./engine.wasm', import.meta.url)))
  return createHost({
    core: wasmCore(module),
    perform: httpEffects('/studio/effect', { token }),
    observe(_, { view, effect }) {
      // Neither API payloads nor private draft IDs cross the renderer boundary.
      const projection = publicView(view, { outputSchema })
      const trace = {
        revision: view.stamp.revision,
        phase: view.phase,
        request: effect?.action ?? null,
        afterMs: effect?.afterMs ?? null,
      }
      self.postMessage({ view: { ...projection, stamp: view.stamp }, trace })
    },
  })
}

self.onmessage = async ({ data: { event, init } }) => {
  try {
    host ??= await start(init)
    await host.send(event, () => {})
    self.postMessage({ done: true })
  } catch (e) {
    self.postMessage({ error: e.code ?? 'ENGINE_UNAVAILABLE', diagnostic: e.diagnostic })
  }
}
