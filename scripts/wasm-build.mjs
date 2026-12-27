// Dependency panic locations survive symbol stripping. Keep remapping local
// to Wasm target builds, without changing native diagnostics or CLI paths.
import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { root } from '../node/paths.mjs'

function prefixes(env) {
  const home = homedir()
  const paths = new Map()
  for (const [from, to] of [
    [home, '/build-home'],
    [root, '/kkwari'],
    [env.CARGO_HOME || resolve(home, '.cargo'), '/cargo'],
  ]) {
    const path = resolve(root, from)
    paths.set(path, to)
    try {
      paths.set(realpathSync.native(path), to)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  // Rust uses the last matching prefix. Map more specific directories last.
  return [...paths].filter(([p, q]) => p !== '/' && p !== q).sort(([a], [b]) => a.length - b.length)
}

export function wasmBuild(env) {
  const flags = prefixes(env).map(([path, name]) => '--remap-path-prefix=' + path + '=' + name)
  if (flags.some((flag) => flag.includes('\x1f'))) throw Error('INVALID_BUILD_PATH')
  // Cargo's environment overrides its config. Preserve the caller's flags,
  // including encoded values with embedded spaces.
  if (env.CARGO_ENCODED_RUSTFLAGS !== undefined || env.RUSTFLAGS !== undefined) {
    const previous = env.CARGO_ENCODED_RUSTFLAGS ?? env.RUSTFLAGS.split(' ').filter(Boolean).join('\x1f')
    const encoded = [previous, ...flags].filter(Boolean).join('\x1f')
    return { env: { ...env, CARGO_ENCODED_RUSTFLAGS: encoded }, args: [] }
  }
  const key = env.CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS
    ? 'target.wasm32-unknown-unknown.rustflags'
    : 'build.rustflags'
  return { env, args: ['--config', key + '=' + JSON.stringify(flags)] }
}

export function checkWasmPaths(bytes, env = process.env) {
  for (const [prefix] of prefixes(env)) if (bytes.includes(prefix + '/')) throw Error('WASM_LOCAL_PATH')
  return bytes
}
