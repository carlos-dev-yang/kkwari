// Called by the local test host after it has copied the site, before Go starts.
// The original build and any existing store database stay untouched.
import { copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export function requireBuild() {
  const root = new URL('../../dist/client/', import.meta.url)
  const missing = path => {
    console.error('Incomplete build at dist/client/' + path + '. From the full project root run npm ci and npm run build.')
    process.exit(1)
  }
  const manifest = 'site/files.json'
  if (!existsSync(new URL('folio', root))) missing('folio')
  let files
  try {
    files = JSON.parse(readFileSync(new URL(manifest, root), 'utf8'))
  } catch {
    missing(manifest)
  }
  if (!Array.isArray(files)) missing(manifest)
  for (const asset of ['assets/kkwari.js', 'assets/worker.js']) {
    if (!files.includes(asset) || !existsSync(new URL('site/' + asset, root)))
      missing('site/' + asset)
  }
}

export function prepare(dir) {
  const site = join(dir, 'site')
  const manifest = join(site, 'files.json')
  const files = new Set(JSON.parse(readFileSync(manifest, 'utf8')))
  for (const name of ['room.html', 'order.css', 'order.mjs']) {
    const key = name === 'room.html' ? name : 'assets/' + name
    copyFileSync(new URL(name, import.meta.url), join(site, key))
    rmSync(join(site, key + '.gz'), { force: true })
    files.add(key)
  }
  writeFileSync(manifest, JSON.stringify([...files].sort()))
}
