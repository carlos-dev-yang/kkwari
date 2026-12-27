import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { root } from '../node/paths.mjs'

test('browser and validation binaries do not reveal local registry or checkout paths', () => {
  const release = readFileSync(root + 'dist/release', 'utf8').trim()
  for (const name of [
    'engine.wasm',
    'guard.wasm',
    'studio/press.wasm',
    'site/studio-ui/engine.wasm',
    'site/assets/' + release + '/engine.wasm',
  ]) {
    const bytes = readFileSync(root + 'dist/' + name)
    assert.equal(WebAssembly.validate(bytes), true, name)
    for (const from of [homedir(), process.env.CARGO_HOME, root].filter(Boolean)) {
      const prefix = resolve(from) + '/'
      if (prefix !== '//') assert.equal(bytes.includes(prefix), false, 'Local path in ' + name)
    }
  }
})

test('reject leftover paths before publishing and keep custom Cargo arguments intact', async () => {
  const { wasmBuild, checkWasmPaths } = await import('../scripts/wasm-build.mjs')
  const env = { CARGO_HOME: '/another directory/registry', CARGO_ENCODED_RUSTFLAGS: '-C\x1fopt-level=s' }
  const settings = wasmBuild(env)
  const flags = settings.env.CARGO_ENCODED_RUSTFLAGS.split('\x1f')
  assert.deepEqual(flags.slice(0, 2), ['-C', 'opt-level=s'])
  assert.ok(flags.includes('--remap-path-prefix=/another directory/registry=/cargo'))
  assert.equal(env.CARGO_ENCODED_RUSTFLAGS, '-C\x1fopt-level=s')
  const plain = wasmBuild({ RUSTFLAGS: '-C  opt-level=z' })
  assert.deepEqual(plain.env.CARGO_ENCODED_RUSTFLAGS.split('\x1f').slice(0, 2), ['-C', 'opt-level=z'])
  const defaults = wasmBuild({})
  assert.equal(defaults.env.CARGO_ENCODED_RUSTFLAGS, undefined)
  assert.ok(defaults.args.some((arg) => arg.startsWith('build.rustflags=')))
  const artifact = Buffer.from('bytes\0' + env.CARGO_HOME + '/sensitive/src/file.rs')
  assert.throws(() => checkWasmPaths(artifact, env), { message: 'WASM_LOCAL_PATH' })
  assert.doesNotThrow(() => checkWasmPaths(Buffer.from('/cargo/registry/src/lib.rs'), env))
})
