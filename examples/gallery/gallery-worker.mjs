// The worker owns the compiled module, the workflow queue, the upstream
// connection and one ordered UI publisher. No capability is set by a renderer.
import { wasmCore } from '/engine/wasm.mjs'
import { openController } from '/engine/bind.mjs'
import { createHost } from '/engine/host.mjs'
import { synchronize } from '/engine/session.mjs'
import { serveStream } from '/engine/publisher.mjs'
import binding from '/engine/binding.mjs'
import { openSource } from './source.mjs'

function link({ url, transport }, { signal, packet, disconnect, alive }) {
  let conn
  if (transport === 'ws') {
    const target = new URL(url)
    target.protocol = target.protocol === 'https:' ? 'wss:' : 'ws:'
    conn =
      target.pathname === '/vote/facts/socket'
        ? new WebSocket(target, 'relay.gallery.1')
        : new WebSocket(target)
    conn.onclose = () => disconnect()
  } else conn = new EventSource(url)
  signal.addEventListener('abort', () => conn.close(), { once: true })
  conn.onerror = () => disconnect()
  conn.onmessage = (event) => {
    if (event.data === ':alive') return alive()
    if (typeof event.data !== 'string' || event.data.length > 32768) return disconnect('INVALID_RESPONSE')
    packet(event.data, transport === 'sse' ? event.lastEventId : undefined)
  }
  if (transport === 'ws') return (bytes) => conn.send(bytes)
}

async function start({ base, transport }) {
  if (!['/wall', '/vote'].includes(base)) throw Error('Unexpected deployment')
  const life = new AbortController()
  let task, stream
  function stop(code = 'DISCONNECTED') {
    if (life.signal.aborted) return
    life.abort()
    if (stream) stream.end(code)
    else self.postMessage({ error: code })
    task?.close().catch(() => {})
  }
  const core = wasmCore(await WebAssembly.compileStreaming(fetch('/engine/engine.wasm')))
  const wall = base === '/wall'
  const source = await openSource({
    root: self.location.origin + base + '/facts/',
    actor: wall ? 'wall' : 'voter',
    signal: life.signal,
    transport,
    link,
    decode: core.decode,
    scoped: true,
  })
  const owner = await openController(createHost({ core, perform: source.perform }), binding, {
    module: binding.id,
    grants: wall ? ['audience'] : ['audience', 'voter'],
    profile: binding.profile,
    scope: 'review',
  })
  task = await synchronize(
    owner,
    { open: 'gallery.read', refresh: 'gallery.read', stableBy: 'turn' },
    { follow: source.follow },
  )
  stream = serveStream({
    id: crypto.randomUUID(),
    owner: task,
    frames: {
      start() {},
      end() {},
      ready: () => true,
      write: (packet) => self.postMessage(packet),
      onIntent: (receive) => {
        self.onmessage = ({ data }) => receive(data)
      },
    },
    drop: stop,
    authorized: () => !life.signal.aborted,
    decode: core.decode,
  })
  stream.start()
}
self.onmessage = ({ data }) => {
  self.onmessage = null
  start(data).catch((e) => self.postMessage({ error: e?.code ?? 'WORKER_FAILED' }))
}
