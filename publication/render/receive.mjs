// Read the exact v1 JSON wire bytes. Both the optional live form and
// third-party clients must reject an altered reply under a stale digest.
import { fail } from '../values.mjs'
import { checkDocument, checkRows } from '../wire.mjs'

const encoder = new TextEncoder()
async function hash(value) {
  const bytes = await crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify(value)))
  return Array.from(new Uint8Array(bytes), (x) => x.toString(16).padStart(2, '0')).join('')
}

async function receive(response, kind, url, revision) {
  if (response.status === 409) fail('REVISION_CHANGED')
  if (response.status !== 200) fail('READ_UNAVAILABLE')
  if (response.headers.get('content-type')?.split(';')[0] !== 'application/json') fail('INVALID_DOCUMENT')
  const bytes = await response.arrayBuffer()
  let doc
  try {
    const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    doc = JSON.parse(raw)
    // The v1 wire representation has an exact ordering and a terminal LF.
    if (raw !== JSON.stringify(doc) + '\n') fail('INVALID_DOCUMENT')
  } catch {
    fail('INVALID_DOCUMENT')
  }
  if (doc?.protocol !== 'relay.document/1' || doc.kind !== kind || doc.url !== url)
    fail('INVALID_DOCUMENT')
  const { revision: actual, ...payload } = doc
  const header = response.headers.get('relay-revision')
  if (
    (revision !== undefined && actual !== revision) ||
    ((kind === 'result' || header !== null) && actual !== header) ||
    actual !== (await hash(payload))
  )
    fail('REVISION_CHANGED')
  return doc
}

export async function receivePage(response, url, revision) {
  const doc = await receive(response, 'page', url, revision)
  checkDocument(doc)
  return doc
}

// An already open form can outlive a release. Compare its pinned descriptor
// before accepting any new row, even if the response hash is self-consistent.
export async function receiveResult(response, url, expected) {
  const doc = await receive(response, 'result', url)
  const { revision, rows, ...descriptor } = doc
  if (expected !== (await hash(descriptor))) fail('DOCUMENT_CHANGED')
  checkRows(doc)
  return doc
}
