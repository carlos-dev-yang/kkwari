import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

// The same module can run from packages/kkwari in the source tree or at
// the root of the npm package. Never search the caller's working directory.
const kit = import.meta.dirname.endsWith(sep + 'packages' + sep + 'kkwari')
  ? resolve(import.meta.dirname, '../..')
  : import.meta.dirname
const read = (file) => readFileSync(join(kit, file), 'utf8')
const binaryName = 'kkwari-native'

function fail(code, fields = {}) {
  throw Object.assign(new Error(code), { diagnostic: { code, ...fields } })
}

// init owns the one-time write. Subsequent builds use the application's
// manifest, dependencies, profiles and lock, including any user edits.
export function cargoFiles() {
  const engine = '../node_modules/kkwari/engine'
  // The application chooses its own license. The installed framework keeps its notice.
  let manifest = read('engine/Cargo.toml').replace(/^license = "MIT"\n/m, '')
  for (const [from, to] of [
    ['[lib]', '[lib]\nname = "kkwari_engine"\npath = "' + engine + '/src/lib.rs"'],
    ['path = "src/main.rs"', 'path = "' + engine + '/src/main.rs"'],
    ['[features]', '[features]\nkkwari-focus = []'],
  ]) {
    if (!manifest.includes(from)) fail('INVALID_ENGINE_MANIFEST', { detail: from })
    manifest = manifest.replace(from, to)
  }
  // Cargo hashes the absolute location of a dependency outside the workspace
  // into the engine's crate metadata. Give the compiler a stable relative
  // package path, keeping its actual Rust sources in the installed package.
  // It remains a build dependency outside the app's workspace test targets.
  const compiler = read('engine/compiler/Cargo.toml').replace(
    /^path = "(.+\.rs)"$/gm,
    'path = "../' + engine + '/compiler/$1"',
  )
  const lock = read('Cargo.lock')
    .split('[[package]]')
    .filter((section) => !section.startsWith('\nname = "kkwari-publication"\n'))
    .join('[[package]]')
  return {
    'Cargo.toml': manifest + `
[workspace]
resolver = "3"
exclude = ["compiler"]

# These are app-owned defaults. Cargo can still reuse unchanged dependencies.
[profile.dev]
debug = 0
incremental = false

[profile.release]
opt-level = "s"
strip = "symbols"
`,
    'compiler/Cargo.toml': compiler,
    'Cargo.lock': lock,
    // Track the first baseline without watching the engine's own target/.
    'published/.gitkeep': '',
    'build.rs': `use std::path::Path;

fn main() {
    let engine = Path::new(env!("CARGO_MANIFEST_DIR"));
    println!("cargo:rustc-env=KKWARI_RELEASE={}", env!("CARGO_PKG_VERSION"));
    println!("cargo:rerun-if-env-changed=KKWARI_APP_INPUTS");
    if let Ok(stamp) = std::env::var("KKWARI_APP_INPUTS") {
        if stamp.len() == 64 && stamp.bytes().all(|b| b.is_ascii_hexdigit()) {
            println!("cargo:rustc-env=KKWARI_APP_INPUTS={stamp}");
        }
    }
    let only = if cfg!(feature = "kkwari-focus") {
        println!("cargo:rerun-if-env-changed=KKWARI_APP_ONLY");
        std::env::var("KKWARI_APP_ONLY").ok()
    } else {
        None
    };
    if let Err(diag) = kkwari_compiler::build_app(engine, only.as_deref()) {
        println!("cargo:error=KKWARI {diag}");
        std::process::exit(1);
    }
}
`,
  }
}

function diagnostics(stderr, messages, app) {
  const diagnostic = stderr.match(/(?:^|: |cargo:error=)KKWARI (?:features\/([^/]+)\/contract\.json )?(.+)/m)
  if (diagnostic) {
    const [, id, error] = diagnostic
    const file = id && 'engine/features/' + id + '/contract.json'
    if (error.startsWith('{')) {
      const strict = JSON.parse(error)
      fail(strict.code, { file, ...strict })
    }
    const source = error.match(/^(AMBIENT_INPUT|RULE_BOUNDARY) (.+):(\d+) (.*)$/)
    if (source) {
      const [, code, path, line, detail] = source
      fail(code, { file: 'engine/' + path.replaceAll('\\', '/'), line: Number(line), detail })
    }
    const [code, ...rest] = error.split(' ')
    const path = rest[0]?.startsWith('$') ? rest.shift() : undefined
    fail(code, { file, path, detail: rest.join(' ') })
  }
  const errors = messages.filter((m) => m.message?.level === 'error')
  const error = (errors.find((m) => m.message.spans?.length) ?? errors[0])?.message
  const span = error?.spans.find((s) => s.is_primary) ?? error?.spans[0]
  const detail = error?.message ?? stderr.trim()
  fail(error?.code?.code ?? 'COMPILE_ERROR', {
    file:
      span &&
      relative(app, resolve(app, 'engine', span.file_name))
        .split(sep)
        .join('/'),
    line: span?.line_start,
    column: span?.column_start,
    detail: detail.slice(0, 800),
    help: error?.children.find((child) => child.level === 'help')?.message,
  })
}

function environment(id) {
  const env = { ...process.env }
  for (const key of ['KKWARI_APP_ONLY', 'KKWARI_APP_INPUTS', 'KKWARI_RELEASE', 'RELAY_RELEASE'])
    delete env[key]
  if (id) env.KKWARI_APP_ONLY = id
  return env
}

function messages(output) {
  return output
    .split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line))
}

function cargo(engine, env, args, version) {
  const run = (...flags) =>
    spawnSync('cargo', [...args, ...flags], {
      cwd: engine,
      env,
      encoding: 'utf8',
      maxBuffer: 24 * 1024 * 1024,
    })
  // Cargo compares option_env! with its own [env] setting before applying
  // rustc-env from build.rs. Keep both on the app's version or a forced lab
  // setting would mark a clean build dirty forever. Cargo accepts [env]
  // entries as strings or tables, and refuses to merge the two shapes.
  const value = JSON.stringify(version)
  let result = version ? run('--config', 'env.KKWARI_RELEASE=' + value) : run()
  if (version && result.status && result.stderr.includes('failed to merge key `KKWARI_RELEASE`'))
    result = run(
      '--config',
      'env.KKWARI_RELEASE.value=' + value,
      '--config',
      'env.KKWARI_RELEASE.relative=false',
    )
  if (result.error) fail('CARGO_UNAVAILABLE', { detail: result.error.message })
  if (result.status !== 0) diagnostics(result.stderr, messages(result.stdout), dirname(engine))
  return result.stdout
}

const stat = (path) => lstatSync(path, { throwIfNoEntry: false })
function digest(base, files) {
  const h = createHash('sha256')
  for (const file of [...files].sort()) {
    const data = readFileSync(file)
    h.update(JSON.stringify([relative(base, file), data.length])).update(data)
  }
  return h.digest('hex')
}

// Rust owns contract validation. Import names only narrow the set of
// sibling files that can affect a focused compile.
function workflowDigest(engine, id) {
  const root = join(engine, 'features')
  const files = new Set()
  function source(file) {
    const info = stat(file)
    if (info?.isSymbolicLink()) fail('INVALID_SOURCE_PATH', { file: relative(dirname(engine), file) })
    return info
  }
  function rust(dir) {
    if (!source(dir)?.isDirectory()) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = join(dir, entry.name)
      if (entry.isDirectory()) rust(file)
      else if (entry.name.endsWith('.rs') && source(file)?.isFile()) files.add(file)
    }
  }
  const ids = id ? [id] : readdirSync(root).filter((name) => !name.startsWith('.'))
  const published = join(engine, 'published')
  source(published)
  for (const name of ids) {
    const dir = join(root, name)
    rust(dir)
    const baseline = join(published, name + '.json')
    if (source(baseline)?.isFile()) files.add(baseline)
    const contract = join(dir, 'contract.json')
    if (!source(contract)?.isFile()) continue
    files.add(contract)
    if (!id) continue
    let imports
    try {
      imports = JSON.parse(readFileSync(contract, 'utf8'))?.imports
    } catch {
      continue
    }
    if (!Array.isArray(imports)) continue
    for (const dep of imports) {
      if (typeof dep !== 'string' || !/^[a-z][a-z0-9]{0,31}$/.test(dep)) continue
      const sibling = join(root, dep)
      const rules = join(sibling, 'rules.rs')
      if (source(sibling)?.isDirectory() && source(rules)?.isFile()) files.add(rules)
    }
  }
  return digest(engine, files)
}

// Ask Cargo to resolve paths, renames, features and transitive build
// dependencies. Workspace membership by itself does not imply an input.
function localPackages(engine, id, wasm) {
  const args = ['metadata', '--format-version', '1', '--locked', '--filter-platform', 'host-tuple']
  if (wasm) args.push('--filter-platform', 'wasm32-unknown-unknown')
  if (id) args.push('--features', 'kkwari-focus')
  const { packages, resolve } = JSON.parse(cargo(engine, environment(id), args))
  const nodes = new Map(resolve.nodes.map((node) => [node.id, node.deps]))
  const used = new Set([resolve.root])
  for (const key of used) {
    for (const dep of nodes.get(key)) {
      if (dep.dep_kinds.some((entry) => entry.kind !== 'dev')) used.add(dep.pkg)
    }
  }
  return packages.filter((pkg) => !pkg.source && used.has(pkg.id))
}

// Cover package manifests, Rust files and data under the source roots of
// local targets. Arbitrary external I/O in a custom build.rs or proc macro
// must still be declared and tracked by its author.
function packageDigest(pkg, engine) {
  const base = dirname(pkg.manifest_path)
  const files = new Set([pkg.manifest_path])
  const roots = new Set([join(base, 'src')])
  for (const target of pkg.targets) {
    if (target.kind.some((k) => ['test', 'example', 'bench'].includes(k))) continue
    files.add(target.src_path)
    if (!target.kind.includes('custom-build')) roots.add(dirname(target.src_path))
    if (base === join(engine, 'compiler') && target.kind.includes('lib'))
      files.add(resolve(dirname(target.src_path), '../src/strict.rs'))
  }
  if (base === engine) files.add(join(base, 'Cargo.lock'))
  function visit(dir, data) {
    if (!stat(dir)?.isDirectory()) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (['.git', '.kkwari', 'node_modules', 'target'].includes(entry.name)) continue
        if (dir === engine && ['features', 'published'].includes(entry.name)) continue
        if (!existsSync(join(path, 'Cargo.toml'))) visit(path, data || roots.has(path))
      } else if (data || entry.name.endsWith('.rs')) {
        if (entry.isSymbolicLink()) fail('INVALID_SOURCE_PATH', { file: relative(dirname(engine), path) })
        if (entry.isFile()) files.add(path)
      }
    }
  }
  visit(base, false)
  for (const root of roots) {
    if (relative(base, root).startsWith('..')) visit(root, true)
  }
  return digest(base, files)
}

export function cargoInputs(project, { id, wasm = false } = {}) {
  const engine = join(realpathSync.native(project), 'engine')
  const packages = localPackages(engine, id, wasm)
  const settings = [engine, dirname(engine)].flatMap((dir) =>
    ['config', 'config.toml'].map((name) => join(dir, '.cargo', name)),
  )
  function snapshot() {
    const deps = Object.fromEntries(packages.map((p) => [p.id, packageDigest(p, engine)]))
    const local = packages.map((p) => [relative(engine, p.manifest_path), deps[p.id]]).sort()
    const hash = createHash('sha256')
      .update(workflowDigest(engine, id))
      .update(digest(engine, settings.filter(existsSync)))
      .update(JSON.stringify(local))
      .digest('hex')
    return { hash, deps }
  }
  const inputs = snapshot()
  return {
    ...inputs,
    version: packages.find((p) => dirname(p.manifest_path) === engine).version,
    ensureCurrent() {
      try {
        if (snapshot().hash === inputs.hash) return
      } catch {
        // A previously readable input was removed or replaced.
      }
      fail('SOURCE_CHANGED', { detail: 'Re-run the command after saving all changes.' })
    },
  }
}

// Cargo only marks a cache that it creates itself. Older releases of the CLI
// created target too early. Leave unmarked directories alone on upgrade.
function cargoTarget(app) {
  const cache = join(app, '.kkwari')
  const parent = stat(cache)
  if (parent && !parent.isDirectory()) fail('CACHE_CONFLICT', { path: '.kkwari' })
  for (const name of ['target', 'target-v2']) {
    const target = join(cache, name)
    const entry = stat(target)
    if (!entry) return target
    if (!entry.isDirectory()) fail('CACHE_CONFLICT', { path: '.kkwari/' + name })
    const marker = join(target, 'CACHEDIR.TAG')
    const tag = stat(marker)
    if (!tag && name === 'target') continue
    if (!tag?.isFile() || !readFileSync(marker, 'utf8').startsWith('Signature: 8a477f597d28d172789f06886806bc55'))
      fail('CACHE_CONFLICT', { path: '.kkwari/' + name, detail: 'Move the unrecognized cache aside and retry.' })
    return target
  }
}

// Cargo normally compares modification times. Before reusing a local path
// crate, invalidate only changed packages in the CLI's target and profile.
// One bounded record per target also covers reverting after a failed build.
function refreshPackages(engine, target, env, wasm, deps) {
  const platform = wasm ? 'wasm32-unknown-unknown' : 'host-tuple'
  const file = join(target, 'kkwari-' + platform + '.json')
  // Defer the first stamp until Cargo has created its target directory.
  if (!stat(target)) return file
  const next = JSON.stringify(deps)
  let previous = {}
  if (stat(file)?.isFile()) {
    const text = readFileSync(file, 'utf8')
    if (text === next) return file
    try {
      previous = JSON.parse(text) ?? {}
    } catch {
      /* recover from an interrupted cache write */
    }
  }
  const changed = Object.keys(deps).filter((key) => deps[key] !== previous[key])
  if (changed.length) {
    cargo(engine, env, [
      'clean',
      '--locked',
      '--target-dir',
      target,
      '--target',
      platform,
      '--profile',
      wasm ? 'release' : 'dev',
      ...changed.flatMap((key) => ['-p', key]),
    ])
  }
  writeStamp(file, next)
  return file
}

function writeStamp(file, next) {
  const temp = mkdtempSync(join(dirname(file), 'stamp-'))
  try {
    writeFileSync(join(temp, 'inputs'), next)
    renameSync(join(temp, 'inputs'), file)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

// Keep private checkout and Cargo paths out of the distributable Wasm.
// Cargo uses spaces in encoded flag values verbatim, including npm app paths.
function remap(app, args, env) {
  const home = homedir()
  const cargo = env.CARGO_HOME ?? join(home, '.cargo')
  const roots = new Map()
  for (const [dir, alias] of [
    [home, '/home'],
    [cargo, '/cargo'],
    [app, '/app'],
  ]) {
    const path = resolve(app, 'engine', dir)
    if (path === alias || dirname(path) === path) continue
    roots.set(path, alias)
    if (existsSync(path)) roots.set(realpathSync.native(path), alias)
  }
  const flags = [...roots]
    .sort(([a], [b]) => a.length - b.length)
    .map(([from, to]) => '--remap-path-prefix=' + from + '=' + to)
  if (flags.some((flag) => flag.includes('\x1f'))) fail('INVALID_BUILD_PATH')
  if (env.CARGO_ENCODED_RUSTFLAGS !== undefined || env.RUSTFLAGS !== undefined) {
    const current = env.CARGO_ENCODED_RUSTFLAGS ?? env.RUSTFLAGS.split(' ').filter(Boolean).join('\x1f')
    env.CARGO_ENCODED_RUSTFLAGS = [current, ...flags].filter(Boolean).join('\x1f')
  } else {
    const key = env.CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS
      ? 'target.wasm32-unknown-unknown.rustflags'
      : 'build.rustflags'
    args.push('--config', key + '=' + JSON.stringify(flags))
  }
  return [...roots.keys()]
}

// Cargo may replace the same executable when the next check selects a
// different module. Keep each caller's binary alive for the CLI invocation.
const runs = []
function pin(target, executable) {
  if (!runs.length)
    process.once('exit', () => {
      for (const dir of runs) rmSync(dir, { recursive: true, force: true })
    })
  const dir = mkdtempSync(join(target, 'run-'))
  runs.push(dir)
  const binary = join(dir, binaryName + (process.platform === 'win32' ? '.exe' : ''))
  copyFileSync(executable, binary)
  return binary
}

// A parent .cargo/config.toml may force an environment value even when the
// process passed a different one. Compare Cargo's selected package *and*
// module set with the request before exposing an executable or Wasm bytes.
function artifact(messages, engine, id, wasm, hash) {
  const manifest = join(engine, 'Cargo.toml')
  const output = messages.find(
    (m) =>
      m.reason === 'compiler-artifact' &&
      m.manifest_path === manifest &&
      (wasm ? m.target.crate_types.includes('cdylib') : m.target.name === binaryName && m.executable),
  )
  if (!output) fail('MISSING_ARTIFACT')
  const build = messages.find(
    (m) => m.reason === 'build-script-executed' && m.package_id === output.package_id,
  )
  if (!build?.out_dir) fail('MISSING_CATALOG')
  const catalog = JSON.parse(readFileSync(join(build.out_dir, 'catalog.json'), 'utf8'))
  const actual = Object.keys(catalog.modules).sort()
  const expected = id
    ? [id]
    : readdirSync(join(engine, 'features'), { withFileTypes: true })
        .filter((item) => item.isDirectory() && !item.name.startsWith('.'))
        .map((item) => item.name)
        .sort()
  if (expected.length !== actual.length || expected.some((name, i) => name !== actual[i])) {
    fail('UNEXPECTED_MODULE', { expected, actual, help: 'Check Cargo overrides of KKWARI_APP_ONLY.' })
  }
  if (!build.env.some(([key, value]) => key === 'KKWARI_APP_INPUTS' && value === hash))
    fail('INPUT_TRACKING_REQUIRED', {
      file: 'engine/build.rs',
      help: 'Preserve the KKWARI_APP_INPUTS directives from kkwari init and remove any Cargo overrides.',
    })
  return output
}

function wasmBytes(output) {
  const file = output.filenames.find((name) => name.endsWith('.wasm'))
  if (!file) fail('MISSING_ARTIFACT')
  return readFileSync(file)
}

export function compile(project, { id, wasm = false, inputs } = {}) {
  const started = performance.now()
  if (typeof project !== 'string' || !isAbsolute(project) || !existsSync(project)) fail('INVALID_PROJECT')
  const app = realpathSync.native(project)
  const engine = join(app, 'engine')
  if (!existsSync(join(engine, 'Cargo.toml'))) fail('MISSING_ENGINE', { file: 'engine/Cargo.toml' })
  const target = cargoTarget(app)
  const args = [
    'build',
    '--locked',
    '--message-format=json',
    '--target-dir',
    target,
    '--manifest-path',
    join(engine, 'Cargo.toml'),
  ]
  const env = environment(id)
  if (id !== undefined) {
    if (
      typeof id !== 'string' ||
      !/^[a-z][a-z0-9]{0,31}$/.test(id) ||
      id === 'all' ||
      read('engine/compiler/keywords.txt').split(/\s+/).includes(id)
    )
      fail('INVALID_MODULE')
    if (!lstatSync(join(engine, 'features', id), { throwIfNoEntry: false })?.isDirectory())
      fail('UNKNOWN_MODULE', { path: 'engine/features/' + id + '/' })
    args.push('--features', 'kkwari-focus')
  }
  inputs ??= cargoInputs(app, { id, wasm })
  env.KKWARI_APP_INPUTS = inputs.hash
  const stamp = refreshPackages(engine, target, env, wasm, inputs.deps)
  const prefixes = wasm ? remap(app, args, env) : []
  if (wasm) args.push('--release', '--lib', '--target', 'wasm32-unknown-unknown')
  else args.push('--bin', binaryName, '--target', 'host-tuple')
  function run() {
    let result
    try {
      result = cargo(engine, env, args, inputs.version)
    } finally {
      try {
        inputs.ensureCurrent()
      } catch (err) {
        rmSync(stamp, { force: true })
        throw err
      }
    }
    return artifact(messages(result), engine, id, wasm, inputs.hash)
  }
  let output = run()
  if (!stat(stamp)) writeStamp(stamp, JSON.stringify(inputs.deps))
  let built
  if (wasm) {
    let bytes = wasmBytes(output)
    const localPath = () => prefixes.some((prefix) => bytes.includes(prefix + sep))
    // Cargo ignores build.rustflags when a target has its own flags.
    // Only append at that level if necessary: always setting target flags
    // would silently suppress the user's ordinary build.rustflags.
    const option = args.findIndex((arg) => arg.startsWith('build.rustflags='))
    if (option >= 0 && localPath()) {
      args[option] = args[option].replace('build.', 'target.wasm32-unknown-unknown.')
      output = run()
      bytes = wasmBytes(output)
    }
    if (localPath()) fail('WASM_LOCAL_PATH')
    if (WebAssembly.Module.imports(new WebAssembly.Module(bytes)).length) fail('UNEXPECTED_WASM_IMPORT')
    built = { bytes }
  } else {
    built = { binary: pin(target, output.executable) }
  }
  return { ...built, buildMs: Math.round(performance.now() - started), rebuilt: !output.fresh }
}
