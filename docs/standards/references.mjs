// Optional, explicit download only. The validators themselves work offline.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import sources from './references.json' with { type: 'json' }

export const cache = join(import.meta.dirname, 'cache')

function verified(bytes, entry) {
  if (createHash('sha256').update(bytes).digest('hex') !== entry.sha256)
    throw Error(
      'REFERENCE_CHANGED ' + entry.file + ' — review the new specification before replacing the pin',
    )
  return bytes
}

export function loadReferences() {
  return Object.fromEntries(
    sources.map((entry) => [entry.file, verified(readFileSync(join(cache, entry.file)), entry)]),
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  mkdirSync(cache, { recursive: true })
  for (const entry of sources) {
    const response = await fetch(entry.url, {
      redirect: 'error',
      credentials: 'omit',
      signal: AbortSignal.timeout(30000),
    })
    if (!response.ok) throw Error('REFERENCE_UNAVAILABLE ' + entry.file)
    const bytes = verified(Buffer.from(await response.arrayBuffer()), entry)
    writeFileSync(join(cache, entry.file), bytes)
    console.log(entry.file, bytes.length)
  }
}
