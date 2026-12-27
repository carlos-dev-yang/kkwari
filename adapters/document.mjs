// For a configured, trusted kkwari publication. The revision detects a torn
// release or changed bytes. Authenticity still comes from the HTTPS origin.
// There is deliberately no session, dispatch, authority or framework import.
import { fail, freeze, trustedUrl } from '../publication/values.mjs'
import { receivePage } from '../publication/render/receive.mjs'

export async function readDocument(canonical, { revision, signal } = {}) {
  const page = trustedUrl(canonical, '$.url')
  if (!page.pathname.endsWith('/')) fail('INVALID_URL', '$.url')
  const url = new URL('document.json', page)
  if (revision !== undefined) {
    if (typeof revision !== 'string' || !/^[0-9a-f]{64}$/.test(revision)) fail('INVALID_REVISION')
    url.searchParams.set('v', revision)
  }
  const response = await fetch(url, {
    credentials: 'omit',
    redirect: 'error',
    headers: { accept: 'application/json' },
    signal,
    referrerPolicy: 'no-referrer',
    cache: 'no-cache',
  })
  const doc = await receivePage(response, page.href, revision)
  return freeze(doc)
}

export async function openDocument(canonical, { revision, signal } = {}) {
  const controller = new AbortController()
  const options = {
    revision,
    signal: signal ? AbortSignal.any([controller.signal, signal]) : controller.signal,
  }
  const first = await readDocument(canonical, options)
  const listeners = new Set()
  let snapshot = first,
    active
  options.signal.addEventListener('abort', () => listeners.clear(), { once: true })
  async function update() {
    const doc = await readDocument(canonical, options)
    if (options.signal.aborted) fail('CLOSED')
    if (doc.revision !== snapshot.revision) {
      snapshot = doc
      for (const notify of [...listeners]) notify()
    }
    return snapshot
  }
  return Object.freeze({
    getSnapshot: () => snapshot,
    getServerSnapshot: () => first,
    subscribe(notify) {
      if (options.signal.aborted) fail('CLOSED')
      listeners.add(notify)
      return () => listeners.delete(notify)
    },
    async refresh() {
      if (options.signal.aborted) fail('CLOSED')
      return (active ??= update().finally(() => {
        active = undefined
      }))
    },
    close: () => controller.abort(),
  })
}
