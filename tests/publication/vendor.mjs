// A different producer may correctly compute a revision over incorrect data.
// Reconstruct the byte format independently of the real publisher and renderer.
import { createHash } from 'node:crypto'

export function revised(doc, mutate) {
  const payload = structuredClone(doc)
  delete payload.revision
  mutate(payload)
  const revision = createHash('sha256').update(JSON.stringify(payload)).digest('hex')
  return { revision, body: JSON.stringify({ ...payload, revision }) + '\n' }
}

export async function replaceDocument(route, mutate) {
  const response = await route.fetch()
  const { revision, body } = revised(await response.json(), mutate)
  // Replacing a body also changes its encoded size and content encoding.
  const headers = { ...response.headers(), 'relay-revision': revision }
  for (const key of ['content-length', 'content-encoding', 'etag']) delete headers[key]
  await route.fulfill({ status: response.status(), headers, body })
}
