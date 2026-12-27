import { devUnit } from './unit.mjs'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, linkSync, readFileSync, rmSync } from 'node:fs'
import { root } from '../node/paths.mjs'
import { wasmBuild, checkWasmPaths } from './wasm-build.mjs'
import { failure, moduleId } from './features.mjs'
export { failure, moduleId }

function contractFailure(stderr) {
  const line = stderr.split('\n').find((s) => s.includes('KKWARI '))
  if (line) {
    const [where, ...rest] = line.slice(line.indexOf('KKWARI ') + 'KKWARI '.length).split(' ')
    if (!where.startsWith('features/')) failure(where, { detail: rest.join(' ') })
    const file = 'engine/' + where
    if (rest[0]?.startsWith('{')) {
      const diag = JSON.parse(rest.join(' '))
      failure(diag.code, { file, ...diag })
    }
    const code = rest.shift() ?? 'INVALID_CONTRACT'
    if (code === 'AMBIENT_INPUT' || code === 'RULE_BOUNDARY') {
      const [name, pos] = rest.shift().split(':')
      failure(code, { file: 'engine/' + name, line: Number(pos), detail: rest.join(' ') })
    }
    const path = rest[0]?.startsWith('$') ? rest.shift() : undefined
    failure(code, { file, path, detail: rest.join(' ') })
  }
}

// Interpret only the named contracts. A UI example never needs the linked
// task binary or compiled handlers of another feature. Cargo owns freshness.
export function contracts(ids, { sources = false } = {}) {
  const modules = [...new Set(ids)].sort()
  if (!modules.length) failure('NO_MODULES')
  for (const id of modules) moduleId(id)
  const env = { ...process.env, CARGO_PROFILE_DEV_DEBUG: '0' }
  env.CARGO_PROFILE_DEV_INCREMENTAL ??= 'false'
  const result = spawnSync(
    'cargo',
    [
      'run',
      '-q',
      '--locked',
      '-p',
      'kkwari-compiler',
      '--bin',
      'kkwari-catalog',
      '--target-dir',
      root + 'target/kkwari-dev',
      '--',
      ...(sources ? ['--sources'] : []),
      ...modules,
    ],
    { cwd: root + 'engine', env, encoding: 'utf8', maxBuffer: 24 * 1024 * 1024 },
  )
  if (result.error) failure('CARGO_UNAVAILABLE')
  if (result.status !== 0) {
    contractFailure(result.stderr)
    failure('COMPILE_ERROR', { detail: result.stderr.trim().slice(0, 550) })
  }
  const catalog = JSON.parse(result.stdout)
  if (Object.keys(catalog.modules).sort().join() !== modules.join()) failure('UNEXPECTED_MODULE')
  if (sources) {
    const supplied = Object.keys(catalog.sources ?? {}).sort()
    if (supplied.join() !== modules.join() || modules.some((id) => typeof catalog.sources[id] !== 'string'))
      failure('MISSING_CONTRACT_SOURCE')
  }
  return catalog
}

export function compile(id, started = performance.now(), { publication = false } = {}) {
  const elapsed = () => Math.round(performance.now() - started)
  const target = root + 'target/kkwari-dev'
  const env = { ...process.env, CARGO_PROFILE_DEV_DEBUG: '0' }
  delete env.KKWARI_ONLY
  delete process.env.KKWARI_ONLY
  if (id) {
    // Focused units are small. Default to reusing Cargo artifacts without
    // keeping a second fine-grained incremental graph per feature. A local
    // Cargo configuration via environment still takes precedence.
    env.CARGO_PROFILE_DEV_INCREMENTAL ??= 'false'
    const dir = moduleId(id)
    if (!existsSync(root + dir)) failure('UNKNOWN_MODULE', { path: dir })
    env.KKWARI_ONLY = process.env.KKWARI_ONLY = id
  }
  const { args, bin } = devUnit(target, id)
  if (!id) args.push('-p', 'kkwari-engine')
  if (publication) args.push('-p', 'kkwari-publication')
  const result = spawnSync(
    'cargo',
    ['build', '--locked', '--bins', '--message-format=json', '--target-dir', target, ...args],
    {
      cwd: root,
      env,
      encoding: 'utf8',
      maxBuffer: 24 * 1024 * 1024,
    },
  )
  if (result.error) failure('CARGO_UNAVAILABLE')
  const messages = result.stdout
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
  if (result.status !== 0) {
    const problem = messages.find((m) => m.message?.level === 'error' && m.message.spans?.length)?.message
    const source = problem?.spans.find((s) => s.is_primary) ?? problem?.spans[0]
    contractFailure(result.stderr)
    failure(problem?.code?.code ?? 'COMPILE_ERROR', {
      file: source?.file_name?.replace(root, ''),
      line: source?.line_start,
      column: source?.column_start,
      detail: (problem?.message ?? result.stderr.trim()).slice(0, 550),
      help: problem?.children.find((c) => c.level === 'help')?.message,
    })
  }
  // Pin this build while another check may replace Cargo's debug binary.
  const run = mkdtempSync(target + '/run-')
  process.once('exit', () => rmSync(run, { recursive: true, force: true }))
  linkSync(target + '/debug/' + bin, run + '/kkwari-native')
  if (publication) linkSync(target + '/debug/kkwari-publication', run + '/kkwari-publication')
  process.env.KKWARI_DEV_DIR = run + '/'
  return {
    buildMs: elapsed(),
    rebuilt: messages.some((m) => m.reason === 'compiler-artifact' && !m.fresh),
  }
}

// An explicit authoring request for Wasm must use Cargo's current output.
// A wire id describes the interface. It cannot detect a rule-only edit.
export function compilePublicWasm() {
  const before = performance.now()
  const env = { ...process.env }
  delete env.KKWARI_ONLY
  delete env.KKWARI_PACKAGE
  const options = wasmBuild(env)
  const result = spawnSync(
    'cargo',
    [
      'build',
      '-p',
      'kkwari-engine',
      '--locked',
      '--release',
      '--lib',
      '--message-format=json',
      '--target',
      'wasm32-unknown-unknown',
      '--target-dir',
      root + 'target',
      ...options.args,
    ],
    { cwd: root, env: options.env, encoding: 'utf8' },
  )
  if (result.status !== 0)
    failure('WASM_BUILD_FAILED', {
      detail: result.stderr?.slice(-800),
      help: 'rustup target add wasm32-unknown-unknown',
    })
  const wasm = new WebAssembly.Module(
    checkWasmPaths(readFileSync(root + 'target/wasm32-unknown-unknown/release/kkwari_engine.wasm')),
  )
  if (WebAssembly.Module.imports(wasm).length) failure('UNEXPECTED_WASM_IMPORT')
  const rebuilt = result.stdout
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .some((m) => m.reason === 'compiler-artifact' && !m.fresh)
  return { wasm, rebuilt, ms: Math.round(performance.now() - before) }
}
