import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { root } from '../node/paths.mjs'
import { digest, fail } from './core.mjs'
import { requireChecked } from './site.mjs'
import { loadRelease, fileName } from './release.mjs'

const runtime = [
  'server/accept.mjs',
  ...['core', 'values', 'failure', 'http', 'release', 'portable'].map(
    (key) => 'publication/' + key + '.mjs',
  ),
]

export function publish(snapshot, out = root + 'dist/public') {
  requireChecked(snapshot)
  if (snapshot.mode !== 'static' || snapshot.lookups.size || snapshot.only)
    fail('STATIC_RELEASE_REQUIRED')
  const base = resolve(out),
    dest = join(base, 'releases')
  mkdirSync(dest, { recursive: true })
  const staging = mkdtempSync(join(dest, '.build-'))
  const pending = join(base, '.current-' + randomUUID())
  const save = (name, bytes) => {
    const file = join(staging, name)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, bytes, { flag: 'wx' })
    return digest(bytes)
  }
  try {
    const files = [...snapshot.files].map(([path, bytes]) => [path, save(fileName(path), bytes)])
    const manifest = {
      version: 1,
      origin: snapshot.origin,
      demo: snapshot.demo,
      runtime: runtime.map((name) => [name, save(name, readFileSync(root + name))]),
      pages: [...snapshot.pages],
      redirects: [...snapshot.redirects],
      gone: [...snapshot.gone],
      files,
    }
    const id = save('release.json', JSON.stringify(manifest, null, 2) + '\n')
    const dir = join(dest, id)
    if (!existsSync(dir)) {
      try {
        renameSync(staging, dir)
      } catch (e) {
        if (!existsSync(dir)) throw e
      }
    }
    // Verify even if the target already exists. Never select stale bytes.
    loadRelease(dir, id)
    writeFileSync(pending, id + '\n', { flag: 'wx' })
    renameSync(pending, join(base, 'current'))
    return { id, dir, webRoot: join(dir, 'site'), files: files.length }
  } finally {
    rmSync(staging, { force: true, recursive: true })
    rmSync(pending, { force: true })
  }
}
