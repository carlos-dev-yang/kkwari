import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// Verify the exact static tree, including the preload index and negotiated
// gzip representations. Paths are relative to the public directory.
const digest = (data) => createHash('sha256').update(data).digest('hex')
export function fingerprint(root) {
  return shipped(join(root, 'dist/client'))
}

// Mobile emulators can outlive a local rebuild. Measure the actual isolated
// deployment used by their Go process, independent of later builds.
export function shipped(deployment) {
  const dir = join(deployment, 'site')
  const paths = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
  const files = Object.fromEntries(
    paths
      .map((f) => {
        const name = join(f.parentPath, f.name)
        return [name.slice(dir.length + 1), digest(readFileSync(name))]
      })
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  )
  const modules = Object.fromEntries(Object.entries(files).filter(([k]) => k.endsWith('.wasm')))
  return {
    files: Object.keys(files).length,
    modules,
    site: digest(JSON.stringify(files)),
    go: digest(readFileSync(join(deployment, 'folio'))),
  }
}
