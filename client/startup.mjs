import { KkwariError } from '../runtime/host.mjs'

// Modules can load in two different realms. Check the functions used on
// each side of the port there, without a probe request or another Worker.
function requireFunctions(code, ...platform) {
  const common = [
    String.prototype.isWellFormed,
    globalThis.AbortController,
    globalThis.TextEncoder,
    globalThis.structuredClone,
    globalThis.queueMicrotask,
  ]
  if ([...common, ...platform].some((fn) => typeof fn !== 'function')) throw new KkwariError(code)
}

export function checkDocument() {
  requireFunctions('UNSUPPORTED_DOCUMENT', globalThis.Worker, globalThis.MessageChannel)
}

export function checkWorker() {
  requireFunctions(
    'UNSUPPORTED_WORKER',
    globalThis.fetch,
    globalThis.crypto?.randomUUID,
    globalThis.TextDecoder,
    globalThis.WebAssembly?.Instance,
    globalThis.WebAssembly?.compileStreaming,
    globalThis.AbortSignal?.timeout,
    globalThis.AbortSignal?.prototype?.throwIfAborted,
  )
}

// The UI has already chosen the transport. An unused alternative need
// not be supported, and a failed switch must keep the current connection.
export function checkTransport(transport) {
  if (transport === 'ws' && typeof WebSocket !== 'function') throw new KkwariError('UNSUPPORTED_WORKER')
  if (transport === 'sse' && typeof EventSource !== 'function') throw new KkwariError('UNSUPPORTED_WORKER')
}
