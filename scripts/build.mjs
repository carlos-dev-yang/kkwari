import { execFileSync, execFile } from 'node:child_process'
import { availableParallelism, totalmem } from 'node:os'
import { promisify } from 'node:util'
import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { compactWasm } from './compact-wasm.mjs'
import { toolsFor, toolName } from '../runtime/tools.mjs'
import { wasmBuild, checkWasmPaths } from './wasm-build.mjs'

// Cargo owns dependency tracking and locking. Native and release Wasm
// share the release directory. The guard profile and isolated Studio pack
// have disjoint destinations, so they can run during the first two steps.
const mode = process.env.KKWARI_BUILD_MODE ?? 'auto'
if (!['auto', 'serial', 'parallel'].includes(mode)) throw Error('Invalid KKWARI_BUILD_MODE')
const parallel =
  mode === 'parallel' ||
  (mode === 'auto' &&
    availableParallelism() >= 6 &&
    totalmem() >= 8 * 2 ** 30 &&
    !process.env.CARGO_BUILD_JOBS)
const jobs = parallel ? Math.max(1, Math.floor(availableParallelism() / 3)) : availableParallelism()
const env = { ...process.env, CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS ?? String(jobs) }
const run = async (name, cmd, args, environment = env) => {
  const before = performance.now()
  try {
    const { stdout, stderr } = await promisify(execFile)(cmd, args, {
      env: environment,
      maxBuffer: 16 * 1024 * 1024,
    })
    if (stderr) process.stderr.write(stderr)
    console.error('kkwari build', name, Math.round(performance.now() - before) + ' ms')
    return stdout
  } catch (e) {
    if (e.stdout) process.stderr.write(e.stdout)
    throw e
  }
}
const build = (name, ...args) => {
  const options = args.includes('wasm32-unknown-unknown') ? wasmBuild(env) : { env, args: [] }
  return run(
    name,
    'cargo',
    ['build', '--locked', '-p', 'kkwari-engine', ...args, ...options.args],
    options.env,
  )
}
const native = () => build('native', '--release', '--bins', '-p', 'kkwari-publication')
const buildClient = () =>
  build('client', '--profile', 'compact', '--lib', '--target', 'wasm32-unknown-unknown')
const guard = () =>
  build('guard', '--lib', '--profile', 'guard', '--features', 'lab', '--target', 'wasm32-unknown-unknown')
const pack = () => run('press', './kkwari', ['pack', 'press'])
console.error('kkwari build', parallel ? 'parallel' : 'serial')
async function prepare() {
  if (!parallel) {
    await native()
    await guard()
    await buildClient()
    return pack()
  }
  // Await every subprocess even on failure. No late writer survives a
  // failed build and none of these outputs are served until checked below.
  const states = await Promise.allSettled([native().then(buildClient), guard(), pack()])
  for (const state of states) if (state.status === 'rejected') throw state.reason
  return states[2].value
}
const press = JSON.parse(await prepare())
const contract = JSON.parse(execFileSync('target/release/kkwari-native', ['--describe']))
const profile = contract.profiles[0].profile
const tools = toolsFor(contract, 'propose', profile)
const ids = new Set()
for (const c of contract.commands) {
  if (ids.has(c.action)) throw new Error('Duplicate action ' + c.action)
  ids.add(c.action)
  if (c.access === 'write' && !contract.commands.find((r) => r.action === c.recover && r.access === 'read')) {
    throw new Error('Missing lookup for ' + c.action)
  }
  if (
    c.inputSchema.required.some((k) =>
      ['stamp', 'operationId', 'proposalId', 'approved', 'scope'].includes(k),
    )
  ) {
    throw new Error('Host-only field in ' + c.action)
  }
}
if (new Set(tools.map((t) => t.name)).size !== tools.length) throw new Error('Duplicate tool name')
for (const tool of tools) {
  const spec = contract.commands.find((c) => toolName(c.action) === tool.name)
  if (!spec?.scopes.includes('propose')) throw new Error('Unpermitted tool ' + tool.name)
}
mkdirSync('dist', { recursive: true })
const binary = (profile) =>
  checkWasmPaths(readFileSync('target/wasm32-unknown-unknown/' + profile + '/kkwari_engine.wasm'))
const wasm = compactWasm(binary('compact'))
const guardWasm = binary('guard')
writeFileSync('dist/engine.wasm', wasm)
writeFileSync('dist/guard.wasm', guardWasm)
const json = (name, data) => writeFileSync('dist/' + name + '.json', JSON.stringify(data, null, 2) + '\n')
json('contract', contract)
json('tools', { tools })
if (WebAssembly.Module.imports(new WebAssembly.Module(wasm)).length) throw new Error('Unexpected host import')
console.log(
  'kkwari ' +
    contract.engineVersion +
    ' · ' +
    ids.size +
    ' commands · ' +
    tools.length +
    ' tools · Wasm gzip ' +
    gzipSync(wasm, { level: 9 }).length +
    ' bytes',
)
await import('./site.mjs')
// Serve the exact, independently checked single-feature package to Studio.
// The lab above retains the entire catalogue for multi-module comparisons.
assert.ok(press.ok && press.cases > 0 && press.runs === press.cases * 6)
const focused = JSON.parse(readFileSync(press.dir + '/contract.json', 'utf8'))
assert.deepEqual(
  focused.commands,
  contract.commands.filter((c) => c.module === 'press'),
)
assert.deepEqual(focused.profiles, contract.profiles)
assert.deepEqual(focused.output, contract.modules.press.output)
assert.deepEqual(focused.edges, contract.modules.press.edges)
assert.equal(focused.version, contract.modules.press.version)
assert.equal(focused.wireId, press.wireId)
mkdirSync('dist/studio', { recursive: true })
copyFileSync(press.dir + '/engine.wasm', 'dist/studio/press.wasm')
json('studio/worker', { wireId: press.wireId, version: press.version, dir: press.dir })
console.log('Studio · press · Wasm gzip ' + press.sizes['engine.wasm'].gzip9 + ' bytes')
await import('./studio.mjs')
const { writeClient } = await import('./stream-client.mjs')
console.log('kkwari stream · ESM gzip ' + (await writeClient()).gzip9 + ' bytes')
const { formBundle } = await import('./publication-client.mjs')
writeFileSync('dist/public-form.mjs', await formBundle())
