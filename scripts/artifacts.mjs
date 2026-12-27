// Validate a fresh staging tree. Never import a possibly modified cache.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

function fail(code, detail) {
  throw Object.assign(new Error(code), { code, diagnostic: { code, detail } })
}

// Link both real public roots with Node's ESM loader. Bare package imports,
// parent paths and a missing transitive dependency fail even on a developer
// machine with node_modules. Optional React/Vue entry points are separate.
export function verifyEntry(dir, id) {
  const probe = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      `
    import { registerHooks } from 'node:module'
    import { dirname } from 'node:path'
    import { fileURLToPath } from 'node:url'
    registerHooks({
      resolve(specifier, context, next) {
        if (!specifier.startsWith('./')) throw Error('non-local import ' + specifier)
        const result = next(specifier, context)
        if (dirname(fileURLToPath(result.url)) !== process.cwd()) throw Error('outside static package')
        return result
      }
    })
    const api = await import('./index.mjs')
    if (api.moduleName !== process.argv[1] || typeof api.open !== 'function' || typeof api.openView !== 'function')
      throw Error('invalid static entry')
    globalThis.self = {}
    await import('./worker.mjs')
    if (typeof self.onmessage !== 'function') throw Error('missing worker handler')
  `,
      id,
    ],
    { cwd: dir, encoding: 'utf8', timeout: 10000 },
  )
  if (probe.status !== 0) fail('PACKAGE_ENTRY', probe.error?.code ?? probe.stderr?.slice(0, 700))
}

function compare(dir, files) {
  const missing = new Set(files.keys())
  function visit(prefix) {
    for (const item of readdirSync(join(dir, prefix), { withFileTypes: true })) {
      const name = prefix + item.name
      if (item.isDirectory() && [...missing].some((file) => file.startsWith(name + '/'))) {
        visit(name + '/')
      } else if (
        !item.isFile() ||
        !missing.delete(name) ||
        !readFileSync(join(dir, name)).equals(Buffer.from(files.get(name)))
      ) {
        fail('MODIFIED_PACKAGE', name)
      }
    }
  }
  if (!lstatSync(dir).isDirectory()) fail('MODIFIED_PACKAGE', 'directory')
  visit('')
  if (missing.size) fail('MODIFIED_PACKAGE', missing.values().next().value)
}

export function publishArtifacts(base, files, describe, verify) {
  const hash = createHash('sha256')
  for (const [name, data] of files) {
    if (!/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*\.[a-z0-9]+$/.test(name)) fail('INVALID_ARTIFACT', name)
    hash
      .update(name)
      .update('\0' + Buffer.byteLength(data) + '\0')
      .update(data)
  }
  const key = hash.digest('hex').slice(0, 16)
  const dir = join(base, key)
  mkdirSync(base, { recursive: true })
  const tmp = mkdtempSync(join(base, '.build-'))
  const staged = join(tmp, 'files')
  try {
    for (const [name, data] of files) {
      const target = join(staged, name)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, data)
    }
    verify?.(staged)
    if (!lstatSync(dir, { throwIfNoEntry: false })) {
      try {
        renameSync(staged, dir)
      } catch (error) {
        if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error
      }
    }
    compare(dir, files)
    const info = describe(key)
    writeFileSync(join(tmp, 'current.json'), JSON.stringify(info) + '\n')
    renameSync(join(tmp, 'current.json'), join(base, 'current.json'))
    return info
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}
