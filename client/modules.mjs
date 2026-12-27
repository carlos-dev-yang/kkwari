import { KkwariError } from '../runtime/host.mjs'

// One replaceable slot per static module, not one per release. A slot
// never contains an API response, permission or engine instance. Match the
// complete digest in this build's manifest before instantiating any bytes.
const cacheName = 'relay-static-modules-v1'
let storage
async function lookup(slot, digest) {
  let pool
  try {
    if (!crypto.subtle?.digest || !WebAssembly.compile) return {}
    pool = await (storage ??= globalThis.caches?.open(cacheName))
    const saved = await pool?.match(slot)
    if (saved) {
      const bytes = await saved.arrayBuffer()
      const sum = await crypto.subtle.digest('SHA-256', bytes)
      if (btoa(String.fromCharCode(...new Uint8Array(sum))) === digest) return { pool, bytes }
    }
  } catch {
    // Access to storage itself, as well as a cache operation, can fail.
  }
  return { pool }
}
async function cached(slot, digest) {
  // A stalled storage backend cannot own the Worker startup deadline.
  // Only the winning read can proceed to compilation.
  let timer
  const skip = new Promise((resolve) => {
    timer = setTimeout(() => resolve({}), 750)
  })
  try {
    return await Promise.race([lookup(slot, digest), skip])
  } finally {
    clearTimeout(timer)
  }
}
export async function loadModule({ id, file, digest }, notify, signal) {
  const start = performance.now(),
    slot = '/engine/' + id + '.wasm'
  const { pool, bytes } = await cached(slot, digest)
  signal?.throwIfAborted()
  if (bytes) {
    try {
      const module = await WebAssembly.compile(bytes)
      notify({
        type: 'compile',
        id,
        source: 'slot',
        readyMs: performance.now() - start,
        wire: 0,
        decoded: bytes.byteLength,
      })
      return module
    } catch {
      // Fall through to the integrity-checked network resource.
    }
  }
  try {
    const r = await fetch(file, { signal, redirect: 'error', cache: 'force-cache', integrity: 'sha256-' + digest })
    const headers = performance.now()
    if (!r.ok || r.headers.get('content-type') !== 'application/wasm')
      throw new KkwariError('WASM_UNAVAILABLE')
    let copy
    try {
      if (pool) copy = r.clone()
    } catch {}
    const module = await WebAssembly.compileStreaming(r)
    const readyMs = performance.now() - start
    const timing = performance.getEntriesByName?.(r.url, 'resource').at(-1)
    if (copy)
      Promise.resolve()
        .then(() => pool.put(slot, copy))
        .catch(() => {})
    notify({
      type: 'compile',
      id,
      source: 'fetch',
      headersMs: headers - start,
      readyMs,
      encoded: timing?.encodedBodySize ?? null,
      wire: timing?.transferSize ?? null,
      decoded: timing?.decodedBodySize ?? null,
      contentLength: Number(r.headers.get('content-length')) || null,
      encoding: r.headers.get('content-encoding'),
    })
    return module
  } catch {
    throw new KkwariError('WASM_UNAVAILABLE')
  }
}
