// Keep the same operation lifetime in the document and Worker, including
// WebViews without Promise.withResolvers or AbortSignal.any. Never patch globals.
export function deferred() {
  if (typeof Promise.withResolvers === 'function') return Promise.withResolvers()
  let resolve, reject
  const promise = new Promise((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

// Only for internal, already validated signals. On older browsers an owner
// could otherwise retain every completed request until the entire app closed.
export function joinSignals(...sources) {
  if (typeof AbortSignal.any === 'function')
    return { signal: AbortSignal.any(sources), dispose() {} }
  const joined = new AbortController()
  function dispose() {
    for (const source of sources) source.removeEventListener('abort', cancel)
  }
  function cancel({ target }) {
    dispose()
    joined.abort(target.reason)
  }
  const ended = sources.find((source) => source.aborted)
  if (ended) joined.abort(ended.reason)
  else for (const source of sources) source.addEventListener('abort', cancel, { once: true })
  return { signal: joined.signal, dispose }
}
