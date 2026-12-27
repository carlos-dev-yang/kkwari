import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { root } from '../../node/paths.mjs'

export function source() {
  const hash = createHash('sha256')
  function file(path) {
    if (statSync(root + path).isDirectory()) {
      for (const item of readdirSync(root + path).sort())
        if (!item.startsWith('.') && item !== '__pycache__') file(path + '/' + item)
      return
    }
    hash
      .update(path)
      .update('\0')
      .update(readFileSync(root + path))
      .update('\0')
  }
  for (const path of [
    'Cargo.toml',
    'Cargo.lock',
    'package.json',
    'package-lock.json',
    'kkwari',
    'relay',
    'engine',
    'runtime',
    'client',
    'adapters',
    'backend/folio',
    'node',
    'examples/client-kit',
    'examples/quickstart',
    'examples/order',
    'examples/folio',
    'examples/gallery',
    'experiments/order',
    'experiments/ownership',
    'publication',
    'tests',
    'scripts/client',
    'scripts/review.mjs',
    'scripts/template-api',
    'scripts/template',
    'scripts/author.mjs',
    'scripts/features.mjs',
    'scripts/stats.mjs',
    'scripts/mutate.mjs',
    'scripts/stream-client.mjs',
    'scripts/browser.mjs',
    'scripts/artifacts.mjs',
    'scripts/pack.mjs',
    'scripts/portable',
    'scripts/examples.mjs',
    'scripts/build.mjs',
    'scripts/compact-wasm.mjs',
    'scripts/compile.mjs',
    'scripts/publication.mjs',
    'scripts/view.mjs',
    'scripts/wasm-build.mjs',
    'scripts/unit.mjs',
    'scripts/disposable.mjs',
  ])
    file(path)
  return hash.digest('hex')
}
