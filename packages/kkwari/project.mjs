// Each command runs in a fresh process. Never infer a project from a parent
// workspace, a globally installed CLI, or an old verification environment.
import { createHash } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { root } from '../../node/locations.mjs'
import { failure, moduleId } from '../../scripts/features.mjs'
import { cargoFiles, publishedFiles } from './cargo.mjs'

export const project = join(realpathSync(process.cwd()), './')
const engine = join(project, 'engine')
const cache = join(project, '.kkwari')
const features = join(engine, 'features')
const manifests = ['Cargo.toml', 'Cargo.lock', 'build.rs', 'compiler/Cargo.toml']
const stat = (path) => lstatSync(path, { throwIfNoEntry: false })

export function checkLocation() {
  const here = join(project, 'node_modules', 'kkwari')
  if (!existsSync(here) || realpathSync(here) !== realpathSync(root))
    failure('LOCAL_INSTALL_REQUIRED', { detail: 'Run the CLI from the app containing node_modules/kkwari.' })
}

export function init() {
  if (stat(engine)) failure('PROJECT_EXISTS', { path: 'engine' })
  const files = { ...cargoFiles(), 'AGENTS.md': readFileSync(root + 'AGENTS.md') }
  const temp = mkdtempSync(join(project, '.kkwari-init-'))
  try {
    for (const [name, source] of Object.entries(files)) {
      const path = join(temp, name)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, source, { flag: 'wx' })
    }
    mkdirSync(join(temp, 'features'))
    renameSync(temp, engine)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
  return {
    ok: true,
    created: [...Object.keys(files).map((name) => 'engine/' + name), 'engine/features/'],
    next: './node_modules/.bin/kkwari new <feature>',
  }
}

export function requireProject(creating = false) {
  if (!stat(engine)?.isDirectory())
    failure('PROJECT_REQUIRED', { path: 'engine', detail: 'Run kkwari init in a fresh app.' })
  if (!stat(join(engine, 'compiler'))?.isDirectory())
    failure('PROJECT_REQUIRED', {
      path: 'engine/compiler',
      detail: 'Restore the local compiler manifest from version control.',
    })
  for (const name of manifests) {
    if (!stat(join(engine, name))?.isFile()) failure('PROJECT_REQUIRED', { path: 'engine/' + name })
  }
  // Git does not keep the empty feature directory from a fresh init.
  if (!stat(features)) {
    if (creating) mkdirSync(features)
    else
      failure('NO_MODULES', { path: 'engine/features', detail: 'Add a workflow with kkwari new <feature>.' })
  }
  if (!stat(features)?.isDirectory()) failure('INVALID_SOURCE_PATH', { file: 'engine/features' })
}

// Exclusive admission covers the native check, the Wasm build and publication.
// Cargo's own lock only spans a single invocation. If a process dies forcibly,
// leave the owner record intact so a user can verify it before removal.
export async function exclusive(run) {
  if (!stat(cache)) {
    try {
      mkdirSync(cache)
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
    }
  }
  if (!stat(cache)?.isDirectory()) failure('CACHE_CONFLICT', { path: '.kkwari' })
  const target = stat(join(cache, 'target'))
  if (target && !target.isDirectory()) failure('CACHE_CONFLICT', { path: '.kkwari/target' })
  const lock = join(cache, 'run.lock')
  try {
    writeFileSync(lock, String(process.pid) + '\n', { flag: 'wx' })
  } catch (e) {
    if (e.code !== 'EEXIST') throw e
    failure('PROJECT_BUSY', {
      path: '.kkwari/run.lock',
      detail: 'Check the recorded process before clearing a stale lock.',
    })
  }
  try {
    return await run()
  } finally {
    rmSync(lock, { force: true })
  }
}

export function requireFeature(id) {
  const dir = moduleId(id)
  if (!stat(project + dir.slice(0, -1))?.isDirectory()) failure('UNKNOWN_MODULE', { path: dir })
}

// Guard the verifier's inputs (including examples and independent suites).
// cargoInputs covers the actual imports and Cargo dependencies separately.
export function sourceState(id, against) {
  const h = createHash('sha256')
  function consume(path) {
    const info = stat(path)
    const name = path.startsWith(project) ? path.slice(project.length) : path
    if (info?.isDirectory()) {
      for (const entry of readdirSync(path).sort()) {
        if (!entry.startsWith('.') || entry.endsWith('.json')) consume(join(path, entry))
      }
    } else if (info?.isFile()) {
      const b = readFileSync(path)
      h.update(JSON.stringify([name, b.length])).update(b)
      return b
    } else failure('INVALID_SOURCE_PATH', { file: name })
  }
  const all = readdirSync(features)
    .filter((n) => !n.startsWith('.'))
    .sort()
  // Keep fresh init fast, but let Rust diagnose a removed last workflow.
  if (!all.length && !publishedFiles(engine).length)
    failure('NO_MODULES', { path: 'engine/features', detail: 'Add a workflow with kkwari new <feature>.' })
  for (const name of manifests) consume(join(engine, name))
  // Keep the exact bytes for Rust's strict decoder. Absence is a separate
  // input so adding or removing a route mid-build also aborts publication.
  function settings(name) {
    const path = join(engine, name)
    const info = stat(path)
    if (info && !info.isFile()) failure('INVALID_SOURCE_PATH', { file: 'engine/' + name })
    return info && consume(path)
  }
  const host = settings('host.json')
  const reads = settings('reads.json')
  if (against) {
    const suite = resolve(project, against)
    if (!stat(suite)?.isDirectory()) failure('INVALID_SUITE', { path: against })
    for (const name of readdirSync(suite)
      .filter((n) => n.endsWith('.json'))
      .sort()) {
      const file = join(suite, name)
      if (!stat(file)?.isFile()) failure('INVALID_SUITE', { path: name })
      consume(file)
    }
  }
  for (const name of all) {
    const path = join(features, name)
    if (id && id !== name) continue
    moduleId(name)
    if (!stat(path)?.isDirectory()) failure('INVALID_SOURCE_PATH', { file: 'engine/features/' + name })
    consume(path)
  }
  return { modules: id ? [id] : all, hash: h.digest('hex'), host, reads }
}
