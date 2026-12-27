import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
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
import { root } from '../../node/locations.mjs'
import { failure } from '../../scripts/features.mjs'
import { surface } from './types.mjs'

const assets = [
  'adapters/realtime.mjs',
  'adapters/recovery.mjs',
  'adapters/stream-codec.mjs',
  ...['app', 'bind', 'client', 'controller', 'host', 'operation', 'publisher', 'stream', 'wasm'].map(
    (s) => 'runtime/' + s + '.mjs',
  ),
]
const digest = (data) => createHash('sha256').update(data).digest('hex')
const marker = '.kkwari-build'
const conflict = () =>
  failure('OUTPUT_CONFLICT', {
    path: 'dist/kkwari',
    detail: 'Use a generated directory only. Move any existing or edited files before rebuilding.',
  })
const stat = (name) => lstatSync(name, { throwIfNoEntry: false })

// Recompute from the actual tree. Never trust paths from the previous
// installation, traverse links or silently replace hand-written UI files.
function identity(directory) {
  const rows = []
  function visit(prefix) {
    for (const name of readdirSync(join(directory, prefix)).sort()) {
      const key = prefix + name
      if (key === marker) continue
      const file = join(directory, key)
      const info = stat(file)
      if (info?.isDirectory()) {
        rows.push([key + '/'])
        visit(key + '/')
      } else if (info?.isFile() && info.nlink === 1) rows.push([key, digest(readFileSync(file))])
      else conflict()
    }
  }
  visit('')
  return 'kkwari.web/1 ' + digest(JSON.stringify(rows)) + '\n'
}

function prior(target) {
  const dir = stat(target)
  if (!dir) return
  if (!dir.isDirectory()) conflict()
  const path = join(target, marker)
  if (!stat(path)?.isFile() || stat(path).nlink !== 1) conflict()
  const key = identity(target)
  if (readFileSync(path, 'utf8') !== key) conflict()
  return key
}

// Use the actual module loader in a disposable process. Neither a bundler
// nor a dependency in the author's node_modules may rescue a broken output.
function verifyGraph(stage) {
  const probe = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      `
    import { registerHooks } from 'node:module'
    import { fileURLToPath } from 'node:url'
    import { sep } from 'node:path'
    registerHooks({resolve(name, context, next) {
      if (!/^\\.\\.?\\//.test(name)) throw Error('Non-local import '+name)
      const result=next(name,context)
      if (!fileURLToPath(result.url).startsWith(process.cwd()+sep)) throw Error('External module')
      return result
    }})
    if (typeof (await import('./index.mjs')).startKkwari !== 'function') throw Error('Missing application entry')
    globalThis.self={}
    await import('./worker.mjs')
    if (typeof self.onmessage !== 'function') throw Error('Missing Worker entry')
    const { host, reads } = (await import('./binding.mjs')).default
    if (reads) await import('./reads.mjs')
    if (host) {
      await import('./session.mjs')
      await import('./streams.mjs')
      await import('./runtime/session.mjs')
    }
  `,
    ],
    { cwd: stage, encoding: 'utf8', timeout: 10000 },
  )
  if (probe.status !== 0)
    failure('INVALID_WEB_ENTRY', { detail: probe.error?.message ?? probe.stderr.slice(0, 600) })
}

export function publish(project, catalog, bytes, ensureCurrent, host, reads) {
  const { binding, types } = surface(catalog, digest(bytes), host, reads)
  const dist = join(project, 'dist')
  if (!stat(dist)) mkdirSync(dist)
  if (!stat(dist)?.isDirectory()) conflict()
  const target = join(dist, 'kkwari')
  const last = prior(target)
  const work = mkdtempSync(join(dist, '.kkwari-stage-'))
  const stage = join(work, 'site')
  const backup = join(work, 'previous')
  const put = (name, data) => {
    const file = join(stage, name)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, data, { flag: 'wx' })
  }
  let keep = false
  try {
    for (const name of assets) put(name, readFileSync(root + name))
    const sdk = ['index.mjs', 'flows.mjs', 'options.mjs', 'page.mjs']
    const loaders = []
    if (reads) {
      sdk.push('reads.mjs')
      loaders.push("reads: () => import('./reads.mjs')")
    }
    if (host) {
      put('runtime/session.mjs', readFileSync(root + 'runtime/session.mjs'))
      sdk.push('session.mjs', 'streams.mjs')
      loaders.push("session: () => import('./session.mjs')")
    }
    for (const name of sdk) put(name, readFileSync(root + 'packages/kkwari/sdk/' + name))
    const worker = readFileSync(root + 'packages/kkwari/sdk/worker.mjs', 'utf8')
    put('worker.mjs', worker + '\ninstallWorker({' + loaders.join(', ') + '})\n')
    put('LICENSE', readFileSync(root + 'LICENSE'))
    put('controller.d.mts', readFileSync(root + 'adapters/controller.d.mts'))
    put('index.d.mts', types)
    put('engine.wasm', bytes)
    // Host and GET paths can change independently of the Wasm. Pair the
    // page and Worker with the complete staged tree and binding.
    if (host || reads) binding.buildId = digest(identity(stage) + JSON.stringify(binding))
    put('binding.mjs', 'export default ' + JSON.stringify(binding) + '\n')
    const next = identity(stage)
    put(marker, next)
    verifyGraph(stage)
    ensureCurrent()
    if (prior(target) !== last || prior(stage) !== next) conflict()
    if (next !== last) {
      if (last) renameSync(target, backup)
      try {
        renameSync(stage, target)
      } catch (error) {
        if (last) {
          try {
            renameSync(backup, target)
          } catch {
            keep = true
            failure('RESTORE_REQUIRED', { path: backup })
          }
        }
        throw error
      }
    }
    return {
      entry: 'dist/kkwari/index.mjs',
      types: 'dist/kkwari/index.d.mts',
      requiresEndpoint: binding.external,
      ...(host && { hosted: Object.keys(host.modules).sort() }),
      wireId: binding.wireId,
      wasmSha256: binding.wasmSha256,
      wasmBytes: bytes.length,
      changed: next !== last,
    }
  } finally {
    if (!keep) {
      try {
        rmSync(work, { recursive: true, force: true, maxRetries: 3 })
      } catch {
        console.error('Clean up unused staging directory ' + work)
      }
    }
  }
}
