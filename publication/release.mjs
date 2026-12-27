// A release lives outside its web root. Hashes detect partial installs
// against a trusted release identifier. They do not authenticate a publisher.
import { readFileSync, lstatSync } from 'node:fs'
import { join } from 'node:path'
import { digest, fail, originOf } from './core.mjs'

export function fileName(path) {
  if (['/.well-known/ai-catalog.json', '/.well-known/ard.json'].includes(path)) return 'site' + path
  if (!/^\/(?:[a-zA-Z0-9_-]+\/)*(?:[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+)?$/.test(path)) fail('INVALID_ASSET')
  return 'site' + path + (path.endsWith('/') ? 'index.html' : '')
}
export function loadRelease(dir, id) {
  const invalid = () => fail('DAMAGED_RELEASE')
  const read = (name, hash) => {
    const path = join(dir, name)
    if (!lstatSync(path).isFile()) invalid()
    const bytes = readFileSync(path)
    if (digest(bytes) !== hash) invalid()
    return bytes
  }
  const data = JSON.parse(read('release.json', id))
  if (data.version !== 1) invalid()
  for (const [name, hash] of data.runtime) read(name, hash)
  const files = new Map(data.files.map(([path, hash]) => [path, read(fileName(path), hash)]))
  return {
    mode: 'static',
    releaseId: id,
    runtimeHash: digest(JSON.stringify(data.runtime)),
    origin: originOf(data.origin),
    demo: data.demo,
    files,
    pages: new Map(data.pages),
    redirects: new Map(data.redirects),
    gone: new Set(data.gone),
    lookups: new Map(),
  }
}
export function currentRelease(base) {
  const id = readFileSync(join(base, 'current'), 'utf8').trim()
  if (!/^[a-f0-9]{64}$/.test(id)) fail('INVALID_RELEASE')
  return loadRelease(join(base, 'releases', id), id)
}
