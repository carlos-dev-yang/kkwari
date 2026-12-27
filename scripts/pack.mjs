// Validate and run the exact Wasm bytes to be distributed. Never publish a
// stale or unchecked engine just because the Cargo build itself succeeded.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { publishArtifacts, verifyEntry } from './artifacts.mjs'
import { gzipSync } from 'node:zlib'
import { manifest, root, active } from '../node/cores.mjs'
import { check } from '../node/checker.mjs'
import { toolsFor } from '../runtime/tools.mjs'
import { failure } from './compile.mjs'
import { wasmBuild, checkWasmPaths } from './wasm-build.mjs'

export async function pack(id) {
  const before = await check(id)
  if (!before.ok) return before
  const target = root + 'target/kkwari-pack'
  const options = wasmBuild({ ...process.env, KKWARI_ONLY: id, KKWARI_PACKAGE: id })
  const built = spawnSync(
    'cargo',
    [
      'build',
      '-p',
      'kkwari-engine',
      '--locked',
      '--release',
      '--lib',
      '--target',
      'wasm32-unknown-unknown',
      '--target-dir',
      target,
      ...options.args,
    ],
    {
      cwd: root,
      env: options.env,
      encoding: 'utf8',
    },
  )
  if (built.status !== 0)
    failure('PACK_BUILD_FAILED', {
      detail: built.stderr?.slice(-800),
      help: 'rustup target add wasm32-unknown-unknown',
    })
  const bytes = checkWasmPaths(readFileSync(target + '/wasm32-unknown-unknown/release/kkwari_engine.wasm'))
  const wasm = new WebAssembly.Module(bytes)
  if (WebAssembly.Module.imports(wasm).length) failure('HOST_IMPORT')
  const report = await check(id, undefined, wasm)
  if (!report.ok) return report
  const { version, output, view, edges, required } = manifest.modules[id]
  const { commands, wireId, profiles, outputSchema } = manifest
  const binding = {
    id,
    version,
    wireId,
    profile: active,
    commands: commands.map(({ module, action, description, inputSchema, access }) => ({
      module,
      action,
      description,
      inputSchema,
      access,
    })),
    external: commands.some((c) => c.requestSchema),
  }
  const data = new Map([
    ['engine.wasm', bytes],
    ['binding.mjs', 'export default ' + JSON.stringify(binding) + '\n'],
    [
      'contract.json',
      JSON.stringify(
        { id, version, wireId, profiles, commands, output, view, edges, required, outputSchema },
        null,
        2,
      ) + '\n',
    ],
    ['tools.json', JSON.stringify({ tools: toolsFor(manifest, 'propose', active) }, null, 2) + '\n'],
  ])
  for (const path of ['index', 'worker'])
    data.set(path + '.mjs', readFileSync(root + 'scripts/portable/' + path + '.mjs'))
  for (const path of [
    'client',
    'store',
    'host',
    'wasm',
    'bind',
    'controller',
    'operation',
    'app',
    'session',
    'stream',
    'publisher',
  ])
    data.set(path + '.mjs', readFileSync(root + 'runtime/' + path + '.mjs'))
  // Optional peer bindings. No framework is loaded by the main entry.
  for (const adapter of ['react', 'vue'])
    data.set(adapter + '.mjs', readFileSync(root + 'adapters/' + adapter + '.mjs'))
  const sizes = {}
  for (const [name, content] of data) {
    sizes[name] = { bytes: Buffer.byteLength(content), gzip9: gzipSync(content, { level: 9 }).length }
  }
  const base = 'dist/packages/' + id
  const { dir, entry } = publishArtifacts(
    root + base,
    data,
    (key) => {
      const dir = base + '/' + key
      return { key, dir, version, wireId, entry: dir + '/index.mjs' }
    },
    (dir) => verifyEntry(dir, id),
  )
  return {
    ok: true,
    module: id,
    version,
    wireId,
    dir,
    entry,
    cases: report.cases,
    runs: report.runs,
    viewChecks: report.viewChecks,
    sizes,
  }
}
