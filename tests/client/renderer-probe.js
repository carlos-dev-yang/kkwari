// Served only in a private test directory. An ordinary renderer can import
// UI code but has no reason to contact a business endpoint or compile Rust.
globalThis.rendererProbe = async () => {
  const denied = []
  document.addEventListener('securitypolicyviolation', (e) => denied.push(e.effectiveDirective))
  function channel(open) {
    return new Promise((resolve) => {
      let link
      try {
        link = open()
      } catch {
        resolve('blocked')
        return
      }
      const timer = setTimeout(() => end('timeout'), 3000)
      function end(status) {
        clearTimeout(timer)
        link.close()
        resolve(status)
      }
      link.onerror = () => end('blocked')
      link.onopen = link.onmessage = () => end('connected')
    })
  }
  const tryIt = async (operation) => {
    try {
      await operation()
      return 'allowed'
    } catch {
      return 'blocked'
    }
  }
  const [read, write, ws, sse, wasm] = await Promise.all([
    tryIt(() => fetch('/v1/feed')),
    tryIt(() => fetch('/v1/posts', { method: 'POST', body: '{}' })),
    channel(() => new WebSocket('ws://' + location.host + '/v1/live/socket?minutes=1')),
    channel(() => new EventSource('/v1/changes/stream')),
    tryIt(() => WebAssembly.compile(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0))),
  ])
  await new Promise((resolve) => setTimeout(resolve, 80))
  return { read, write, ws, sse, wasm, denied }
}
