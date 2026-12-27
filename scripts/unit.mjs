// Give each focused build its own Cargo feature and executable name. Cargo
// owns freshness, tracking, locking and compiler compatibility. There is no
// second cache of binaries or test results maintained by kkwari.
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  writeFileSync,
  renameSync,
  symlinkSync,
} from 'node:fs'
import { relative } from 'node:path'
import { root } from '../node/paths.mjs'

function update(file, content) {
  if (existsSync(file) && readFileSync(file, 'utf8') === content) return
  const tmp = file + '.' + process.pid
  writeFileSync(tmp, content)
  renameSync(tmp, file)
}

function unit(target, id, wasm) {
  const dir = target + '/units/' + id
  mkdirSync(dir, { recursive: true })
  const engine = relative(dir, root + 'engine')
  const source = readFileSync(root + 'engine/Cargo.toml', 'utf8')
  const feature = 'focus-' + id,
    bin = 'kkwari-unit-' + id
  const edits = [
    ['[package]', '[package]\nbuild = "' + engine + '/build.rs"'],
    ['crate-type = ["cdylib", "rlib"]', 'path = "' + engine + '/src/lib.rs"\ncrate-type = ["rlib"]'],
    ['name = "kkwari-native"', 'name = "' + bin + '"'],
    ['path = "src/main.rs"', 'path = "' + engine + '/src/main.rs"'],
    ['path = "compiler"', 'path = "' + (wasm ? '../_compiler' : engine + '/compiler') + '"'],
    ['[features]', '[features]\n' + feature + ' = []'],
  ]
  let manifest = source
  for (const [from, to] of edits) {
    if (!manifest.includes(from)) throw new Error('Update scripts/unit.mjs for engine/Cargo.toml: ' + from)
    manifest = manifest.replace(from, to)
  }
  // Use a separate Cargo unit and a unique final library name for every
  // browser task. Shared dependencies and build scripts still use one target.
  if (wasm) {
    if (!manifest.includes('name = "kkwari-engine"')) throw Error('Check the engine package name')
    manifest = manifest.replace('name = "kkwari-engine"', 'name = "kkwari-browser-' + id + '"')
    manifest = manifest.replace('crate-type = ["rlib"]', 'name = "kkwari_' + id + '"\ncrate-type = ["cdylib"]')
    update(dir + '/Cargo.toml', manifest)
    return
  }
  update(dir + '/Cargo.lock', readFileSync(root + 'Cargo.lock', 'utf8'))
  update(dir + '/Cargo.toml', manifest + '\n[workspace]\nresolver = "3"\n')
  return { args: ['--manifest-path', dir + '/Cargo.toml', '--features', feature], bin }
}

export function devUnit(target, id) {
  if (!id) return { args: [], bin: 'kkwari-native' }
  return unit(target, id, false)
}

// A single cargo invocation can schedule independent libraries in parallel
// and reuse the dependency graph. Do not edit a checked-in workspace or
// resolve a new set of dependencies when a client module is added.
export function browserWorkspace(target, ids) {
  if (!ids.length || new Set(ids).size !== ids.length) throw Error('Expected distinct browser packages')
  for (const id of ids) unit(target, id, true)
  const base = target + '/units/'
  const manifest = base + 'Cargo.toml'
  // Cargo gives external path dependencies a checkout-specific identity.
  // Keep the real compiler in this graph under a stable workspace path,
  // without copying any of its inputs or modifying the source checkout.
  const compiler = base + '_compiler'
  const location = relative(base, root + 'engine/compiler')
  try {
    symlinkSync(location, compiler, 'dir')
  } catch (error) {
    if (error.code !== 'EEXIST' || readlinkSync(compiler) !== location) throw error
  }
  update(manifest, '[workspace]\nresolver = "3"\nmembers = ' + JSON.stringify([...ids, '_compiler']) + '\n')
  // Only the local engine package gets a new name. Keep every version,
  // registry checksum and dependency from the original Cargo.lock.
  const lock = readFileSync(root + 'Cargo.lock', 'utf8')
  const marker = '[[package]]\n'
  const matches = lock.split(marker).filter((p) => p.startsWith('name = "kkwari-engine"\n'))
  if (matches.length !== 1 || matches[0].includes('source = '))
    throw Error('Expected a local engine lock entry')
  const expanded = ids
    .map((id) => matches[0].replace('"kkwari-engine"', '"kkwari-browser-' + id + '"'))
    .join(marker)
  update(
    base + 'Cargo.lock',
    lock.replace(matches[0], () => expanded),
  )
  return { args: ['--manifest-path', manifest, '--workspace', '--exclude', 'kkwari-compiler'] }
}
