// Browser deliverable only. Cargo owns dependency and lockfile freshness.
// Never use the native server or dist/contract.json to infer a Wasm contract.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { root } from '../../node/paths.mjs'
import { browserWorkspace } from '../unit.mjs'
import { wasmBuild, checkWasmPaths } from '../wasm-build.mjs'
import { moduleId } from '../compile.mjs'
import { wasmCore } from '../../runtime/wasm.mjs'
import { createHost } from '../../runtime/host.mjs'
import { openController } from '../../runtime/bind.mjs'
import { moduleIds, sessionFor } from './registration.mjs'

// The growth experiment extends this build list only, never the routes.
export const modules = [...moduleIds]
const active = Object.freeze({ protocol: 1, schema: 1, api: 1, state: 1, writes: true })
export async function buildModules(target = root + 'target/kkwari-browser') {
  for (const id of modules) moduleId(id)
  const start = performance.now()
  const { args } = browserWorkspace(target, modules)
  const env = {
    ...process.env,
    CARGO_PROFILE_RELEASE_OPT_LEVEL: 'z',
    CARGO_PROFILE_RELEASE_LTO: 'false',
    CARGO_PROFILE_RELEASE_CODEGEN_UNITS: '8',
    CARGO_PROFILE_RELEASE_PANIC: 'abort',
    CARGO_PROFILE_RELEASE_STRIP: 'symbols',
  }
  delete env.KKWARI_ONLY
  delete env.KKWARI_PACKAGE
  const options = wasmBuild(env)
  // Yield immediately so the independent Go build can run at the same time.
  const run = await promisify(execFile)(
    'cargo',
    [
      'build',
      '--locked',
      '--lib',
      '--release',
      '--message-format=json',
      '--target',
      'wasm32-unknown-unknown',
      '--target-dir',
      target,
      ...args,
      ...options.args,
    ],
    { cwd: root, env: options.env, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
  ).catch((e) => {
    if (typeof e.code !== 'number') throw e
    return e
  })
  const info = run.stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
  if (run.code)
    throw Error(
      'Browser build failed\n' +
        info
          .filter((m) => m.message?.level === 'error')
          .map((m) => m.message.rendered)
          .join('\n') +
        run.stderr,
    )
  const buildMs = Math.round(performance.now() - start)
  const compiled = info.filter((m) => m.reason === 'compiler-artifact' && !m.fresh).length
  const units = await Promise.all(modules.map((id) => artifactFor(id, info)))
  return { units, buildMs, compiled }
}
async function artifactFor(id, info) {
  const start = performance.now()
  const artifact = info.find((m) => m.reason === 'compiler-artifact' && m.target.name === 'kkwari_' + id)
  const script = info.find(
    (m) => m.reason === 'build-script-executed' && m.package_id === artifact?.package_id,
  )
  if (!script || !artifact)
    throw Error(
      'Missing Cargo metadata for ' +
        id +
        ' ' +
        info
          .filter((m) => m.out_dir)
          .map((m) => m.package_id)
          .join(','),
    )
  const catalog = JSON.parse(readFileSync(join(script.out_dir, 'catalog.json')))
  if (
    Object.keys(catalog.modules).join() !== id ||
    !catalog.commands.length ||
    catalog.commands.some((c) => c.module !== id)
  )
    throw Error('Mixed contract ' + id)
  const binding = {
    id,
    wireId: catalog.wireId,
    version: catalog.modules[id].version,
    profile: active,
    // Keep the catalogue independent of the mutable Worker payload.
    grants: [...catalog.modules[id].view.grants],
    ...sessionFor(id, catalog),
    recoveries: [...new Set(catalog.commands.map((c) => c.recover).filter(Boolean))],
    commands: catalog.commands.map(({ module, action, description, inputSchema, access }) => ({
      module,
      action,
      description,
      inputSchema,
      access,
    })),
  }
  const bytes = checkWasmPaths(readFileSync(artifact.filenames.find((f) => f.endsWith('.wasm'))))
  const compiled = new WebAssembly.Module(bytes)
  if (WebAssembly.Module.imports(compiled).length) throw Error('Unexpected host import')
  // Exercise the actual output with the generated transport contract before copying it.
  const session = await openController(
    createHost({
      core: wasmCore(compiled),
      perform() {
        throw Error('Unexpected I/O on bind')
      },
    }),
    binding,
    {
      module: id,
      scope: 'review',
      profile: active,
      grants: [binding.readGrant],
    },
  )
  await session.close()
  return {
    bytes,
    binding,
    catalog,
    stats: {
      id,
      checkedMs: Math.round(performance.now() - start),
      rebuilt: !artifact.fresh,
      bytes: bytes.length,
    },
  }
}
