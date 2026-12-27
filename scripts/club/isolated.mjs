// Install a local npm package with the Print Club sources outside the
// checkout. No imports from the development project or its node_modules.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync,
} from 'node:fs'
import { isBuiltin } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { basename, delimiter, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { isDeepStrictEqual as same, parseArgs } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { Worker, parentPort, workerData } from 'node:worker_threads'
import vm from 'node:vm'

const repo = resolve(import.meta.dirname, '../..')
const version = '0.1.0'
const vendor = 'vendor/kkwari-' + version + '.tgz'
const bin = 'packages/kkwari/bin.mjs'
const sdkRoot = 'packages/kkwari/sdk/'
const stat = path => lstatSync(path, { throwIfNoEntry: false })
const sha = data => createHash('sha256').update(data).digest('hex')
const inside = (base, path) => path === base || path.startsWith(base + sep)

function requireThat(value, code, detail) {
  if (!value) throw Object.assign(new Error(detail), { code })
}

function options() {
  const spec = { type: 'string' }
  const { values, tokens } = parseArgs({ options: { app: spec, archive: spec, output: spec }, tokens: true })
  requireThat(tokens.length === Object.keys(values).length && Object.values(values).every(Boolean),
    'INVALID_ARGUMENT', 'Use --app <source> --archive <file> --output <new directory> once each')
  return {
    app: resolve(values.app ?? join(repo, 'examples/club')),
    archive: resolve(values.archive ?? join(repo, 'dist/framework', basename(vendor))),
    output: values.output && resolve(values.output),
  }
}

// Reject aliases along the entire path. macOS exposes /tmp and /var via
// system links, including in the standard per-user temporary directory.
function direct(path, code) {
  const physical = realpathSync.native(path)
  const expected = process.platform === 'darwin' ? path.replace(/^\/(tmp|var)(?=\/|$)/, '/private/$1') : path
  requireThat(physical.normalize() === expected.normalize(), code, path)
  return physical
}

// Cargo and rustup search ancestors even with a fresh app manifest, empty
// target directory and sanitized environment. A parent profile can change
// the Wasm bytes while all workflow comparisons still pass.
function checkBuildParents(directory) {
  for (let dir = directory; ; dir = dirname(dir)) {
    for (const name of ['.cargo/config.toml', '.cargo/config', 'rust-toolchain.toml', 'rust-toolchain']) {
      const file = join(dir, name)
      requireThat(!stat(file), 'AMBIENT_BUILD', file)
    }
    if (dirname(dir) === dir) return
  }
}

function createOutput(output, app) {
  const parent = direct(output ? dirname(output) : resolve(tmpdir()), 'OUTPUT_CONFLICT')
  const path = join(parent, output ? basename(output) : 'kkwari club ')
  requireThat(!inside(repo, path) && !inside(app, path) && (!output || !stat(path)), 'OUTPUT_CONFLICT', path)
  checkBuildParents(parent)
  if (!output) return mkdtempSync(path)
  mkdirSync(path, { mode: 0o700 })
  return path
}

function ordinary(path) {
  const info = stat(path)
  requireThat(info?.isFile() && info.nlink === 1, 'SOURCE_PATH', path)
  return readFileSync(path)
}

function tree(root, validate) {
  const files = new Map()
  function visit(prefix) {
    const dir = join(root, prefix)
    requireThat(stat(dir)?.isDirectory(), 'SOURCE_PATH', dir)
    for (const entry of readdirSync(dir).sort()) {
      const name = join(prefix, entry)
      const path = join(root, name)
      const folder = stat(path)?.isDirectory()
      if (validate) requireThat(validate(name, folder), 'SOURCE_PATH', name)
      if (folder) visit(name)
      else files.set(name, ordinary(path))
    }
  }
  visit('')
  return files
}

const allowed = ['LICENSE', 'package.json', 'package-lock.json', 'setup.mjs', 'host.json', 'README.md', 'README.ko.md', '.gitignore']
const directories = ['server', 'web', 'workflows', 'tests']
function sourcePath(name, folder) {
  if (!folder && allowed.includes(name)) return true
  const [root, ...parts] = name.split('/')
  if (!directories.includes(root)) return false
  if (parts.some(p => p.startsWith('.') || /^(node_modules|target|dist|vendor|engine)$/i.test(p))) return false
  if (folder || name.endsWith('.md')) return true
  if (root === 'server') return /^server\/go\.(mod|sum)$/.test(name) || name.endsWith('.go')
  if (root === 'workflows') return name.endsWith('.rs') || basename(name) === 'contract.json'
  if (root === 'tests') return /\.(json|mjs)$/.test(name) && basename(name) !== 'contract.json'
  return /\.(html|css|m?js|svg|png|jpe?g|webp|avif|ico|woff2?)$/.test(name)
}

// Let Node parse static imports and re-exports, including escaped literals.
// Parse local source snapshots without linking or evaluating app modules.
// A worker can enable VM modules without changing how users invoke Node.
// Global stdin and command-line arguments never carry the module graph.
function inspect(sources) {
  const imports = []
  for (const [file, text] of sources) {
    try {
      imports.push(new vm.SourceTextModule(text, { identifier: file }).dependencySpecifiers)
    } catch (error) {
      return { file, reason: error.name }
    }
  }
  return { imports }
}

async function staticImports(sources, kind) {
  const worker = new Worker(new URL(import.meta.url), {
    workerData: { clubSources: sources },
    execArgv: ['--experimental-vm-modules', '--no-warnings'],
    env: {},
  })
  let timer
  try {
    const result = await new Promise((resolve) => {
      worker.once('message', resolve)
      worker.once('error', (error) => resolve({ reason: error.code ?? error.name }))
      worker.once('exit', (code) => resolve({ reason: 'PARSER_EXIT', status: code }))
      timer = setTimeout(() => resolve({ reason: 'TIMEOUT' }), 10000)
    })
    if (result.imports) return result.imports
    throw Object.assign(new Error('Module scan failed'), {
      diagnostic: { code: 'PARSE_FAILED', kind, ...result },
    })
  } finally {
    clearTimeout(timer)
    await worker.terminate()
  }
}

// No application code is executed while checking the graph.
async function references(files, kind = 'app') {
  const sources = [...files].filter(([name]) => /\.m?js$/.test(name)).map(([k, v]) => [k, String(v)])
  const imports = await staticImports(sources, kind)
  function local(file, ref, asset = false) {
    if ((file === 'setup.mjs' || kind === 'kit') && ref.startsWith('node:') && isBuiltin(ref)) return
    if (file.startsWith('web/') && ref === '/kkwari/index.mjs') return
    if (asset && (ref.startsWith('#') || ref === 'data:,' || ref.startsWith('data:image/'))) return
    // SDK modules use the relative addresses of the browser build.
    const sdk = kind === 'kit' && file.startsWith(sdkRoot)
    if (sdk && ref === './binding.mjs') return
    if (kind === 'kit' && ['react', 'vue'].includes(ref) && file === 'adapters/' + ref + '.mjs') return
    const base = sdk && /^\.\/(runtime|adapters)\//.test(ref) ? '.' : dirname(file)
    const path = ref.startsWith('/') ? join('web', ref) : join(base, ref)
    const scope = file.split('/')[0]
    requireThat((asset || /^\.{1,2}\//.test(ref)) && !/^(?:\/\/|[a-z]+:)|[\\%]/i.test(ref) &&
      (kind !== 'app' || path.startsWith(scope + '/')) && files.has(path),
      'EXTERNAL_REFERENCE', file + ' -> ' + ref)
  }
  for (const [i, [name, text]] of sources.entries()) {
    for (const ref of imports[i]) local(name, ref)
    if (kind === 'kit') continue
    // Club loads the browser entry and the Worker loads its optional session
    // lazily. Only literal local addresses can be verified without execution.
    const dynamic = /\b(import|require)(?:\s|\/\*[\s\S]*?\*\/|\/\/[^\n]*)*\(/g
    for (const call of text.matchAll(dynamic)) {
      const tail = text.slice(call.index + call[0].length)
      const literal = tail.match(/^\s*(['"])([^'"\\\s]+)\1\s*\)/)
      requireThat(call[1] === 'import' && literal, 'EXTERNAL_REFERENCE', name + ' dynamic import')
      local(name, literal[2])
    }
    for (const [, ref] of text.matchAll(/new\s+URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url/g))
      local(name, ref)
  }
  if (kind !== 'app') return
  for (const [name, body] of files) {
    if (name.endsWith('.html')) {
      requireThat(!/<script\b[^>]*>\s*[^<\s]/i.test(body), 'EXTERNAL_REFERENCE', name + ' inline script')
      for (const [, ref] of String(body).matchAll(/\b(?:src|href)\s*=\s*["']?([^'"\s>]+)/gi)) local(name, ref, true)
    }
    if (name.endsWith('.css')) {
      for (const [, ref] of String(body).matchAll(/(?:url\(\s*|@import\s+)["']?([^'"\s)]+)/gi)) local(name, ref, true)
    }
    if (name.endsWith('.rs')) requireThat(!/\binclude(?:_str|_bytes)?\s*!|#\s*\[\s*path\s*=/.test(body),
      'EXTERNAL_REFERENCE', name)
  }
  requireThat(!/^\s*replace\b/m.test(files.get('server/go.mod')), 'EXTERNAL_REFERENCE', 'server/go.mod')
}

async function source(app) {
  const files = tree(app, sourcePath)
  for (const name of ['LICENSE', 'package.json', 'setup.mjs', 'host.json', 'server/go.mod', 'web/index.html'])
    requireThat(files.has(name), 'SOURCE_PATH', name)
  const pkg = JSON.parse(files.get('package.json'))
  const deps = pkg.devDependencies
  requireThat(pkg.private === true && pkg.license === 'MIT' && pkg.scripts?.build === 'node setup.mjs && kkwari build --brief' &&
    same(Object.keys(deps ?? {}), ['kkwari']) &&
    ['file:' + vendor, 'file:./' + vendor].includes(deps.kkwari) &&
    !['dependencies', 'optionalDependencies', 'peerDependencies', 'workspaces', 'overrides', 'imports']
      .some(k => pkg[k] && Object.keys(pkg[k]).length), 'APP_MANIFEST', 'package.json')
  await references(files)
  return files
}

// The npm package contains only short, regular package/<path> entries.
// Inspect it before npm can resolve any dependencies. Compare each installed
// file with these bytes, independently of npm's lock verification.
function packageFiles(data) {
  const files = new Map()
  try {
    const raw = gunzipSync(data, { maxOutputLength: 16 * 1024 * 1024 })
    let cursor = 0
    while (cursor < raw.length && raw[cursor]) {
      const h = raw.subarray(cursor, cursor + 512)
      const path = h.toString('utf8', 0, 100).split('\0')[0]
      const size = parseInt(h.toString('ascii', 124, 136), 8)
      const name = path.slice(8)
      requireThat(h[156] === 48 && !h[345] && /^package\/(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*$/.test(path) &&
        !/(^|\/)(node_modules|target|dist|examples|test|tests|features|vendor)\//i.test(name) &&
        !/\.(?:go|wasm|tgz)$/.test(name) && !files.has(name) && size >= 0, 'INVALID_ARCHIVE', path)
      cursor += 512
      files.set(name, raw.subarray(cursor, cursor + size))
      cursor += Math.ceil(size / 512) * 512
    }
    requireThat(raw.length >= cursor + 1024 && !raw.subarray(cursor).some(Boolean), 'INVALID_ARCHIVE', 'tar end')
    const pkg = JSON.parse(files.get('package.json'))
    requireThat(pkg.name === 'kkwari' && pkg.version === version && pkg.private === true &&
      pkg.license === 'MIT' && files.has('LICENSE') && same(pkg.bin, { kkwari: bin }) && files.has(bin) &&
      !['scripts', 'dependencies', 'optionalDependencies', 'devDependencies', 'bundleDependencies',
        'bundledDependencies', 'peerDependencies', 'peerDependenciesMeta']
        .some(key => Object.keys(pkg[key] ?? {}).length),
    'INVALID_ARCHIVE', 'Expected private kkwari@' + version)
    return files
  } catch (e) {
    throw Object.assign(new Error(e.message), { code: 'INVALID_ARCHIVE' })
  }
}

function run(cwd, tool, args, env, step) {
  const result = spawnSync(tool, args, { cwd, env, timeout: 300000, encoding: 'utf8' })
  if (step.startsWith('kkwari ')) {
    let report
    try { report = JSON.parse(result.stdout) } catch { /* CLI stopped before it could report. */ }
    if (report?.ok === false && report.error?.code)
      throw Object.assign(new Error(step), { diagnostic: { ...report.error, step, repro: report.repro } })
    if (result.status === 0 && report?.ok === true) return report
  } else if (result.status === 0) return
  const detail = result.error?.message || result.stdout?.trim() || result.stderr?.trim() || 'exit ' + result.status
  throw Object.assign(new Error(step + ': ' + detail.slice(0, 1200)), { code: 'COMMAND_FAILED' })
}

function install(dir, data, kit, env) {
  const npm = (...args) => run(dir, 'npm', [...args, '--ignore-scripts', '--offline', '--no-fund',
    '--no-audit', '--workspaces=false'], {
    PATH: env.PATH, HOME: env.TMPDIR, TMPDIR: env.TMPDIR, npm_config_update_notifier: 'false',
    npm_config_cache: join(env.TMPDIR, args[0]), npm_config_userconfig: join(env.TMPDIR, 'user.npmrc'),
    npm_config_globalconfig: join(env.TMPDIR, 'global.npmrc'),
  }, 'npm ' + args[0])
  const lock = join(dir, 'package-lock.json')
  if (!stat(lock)) npm('install', '--package-lock-only')
  const bytes = ordinary(lock)
  const { packages, lockfileVersion } = JSON.parse(bytes)
  const pkg = packages?.['node_modules/kkwari']
  requireThat(lockfileVersion === 3 && same(Object.keys(packages ?? {}).sort(), ['', 'node_modules/kkwari']) &&
    same(packages[''].devDependencies, JSON.parse(ordinary(join(dir, 'package.json'))).devDependencies) &&
    pkg.version === version && pkg.resolved === 'file:' + vendor && !pkg.link &&
    pkg.integrity === 'sha512-' + createHash('sha512').update(data).digest('base64'),
  'LOCK_MISMATCH', 'package-lock.json')
  npm('ci')
  function verify() {
    const installed = join(dir, 'node_modules/kkwari')
    const cli = join(dir, 'node_modules/.bin/kkwari')
    requireThat(same(readdirSync(join(dir, 'node_modules')).filter(n => n !== '.package-lock.json').sort(),
      ['.bin', 'kkwari']) && same(readdirSync(dirname(cli)), ['kkwari']) &&
      realpathSync(cli) === join(installed, bin) && same(tree(installed), kit) &&
      bytes.equals(ordinary(lock)) && data.equals(ordinary(join(dir, vendor))), 'INSTALL_MISMATCH', vendor)
    return cli
  }
  verify()
  return verify
}

function verifySource(app, files, scratch) {
  const roots = new Set([...files.keys()].map(file => file.split('/')[0]))
  for (const root of ['engine', 'vendor', 'node_modules', 'package-lock.json',
    ...(scratch ? [basename(scratch)] : ['.kkwari', 'dist', 'club'])]) roots.add(root)
  for (const name of readdirSync(app)) {
    const info = stat(join(app, name))
    requireThat(roots.has(name) && !info.isSymbolicLink(), 'SOURCE_MISMATCH', name)
  }
  for (const root of directories) {
    const original = new Map([...files].filter(([file]) => file.startsWith(root + '/'))
      .map(([file, bytes]) => [file.slice(root.length + 1), bytes]))
    requireThat(same(tree(join(app, root)), original), 'SOURCE_MISMATCH', root)
  }
  for (const name of allowed)
    if (files.has(name)) requireThat(files.get(name).equals(ordinary(join(app, name))), 'SOURCE_MISMATCH', name)
  const features = tree(join(app, 'engine/features'))
  const inputs = [...files].filter(([file]) => /^(workflows|tests)\/[^/]+\//.test(file))
  const expected = new Map(inputs.map(([file, bytes]) => [file.slice(file.indexOf('/') + 1), bytes]))
  requireThat(expected.size && expected.size === inputs.length && same(expected, features) &&
    ordinary(join(app, 'engine/host.json')).equals(files.get('host.json')), 'SOURCE_MISMATCH', 'engine')
  return [...new Set([...features.keys()].map(file => file.split('/')[0]))].sort()
}

const expect = (label, actual, expected) => requireThat(same(actual, expected), 'RESULT_MISMATCH', label)

function compareReport(files, modules, name, report) {
  const cases = [...files.keys()].filter(f => /^tests\/[^/]+\/cases\/[^/]+\.json$/.test(f)).length
  const views = modules.reduce((n, id) => n + JSON.parse(files.get('tests/' + id + '/views.json')).length, 0)
  const targets = name === 'check' ? 1 : 2
  requireThat(cases > 0 && views >= modules.length, 'RESULT_MISMATCH', 'workflow examples')
  expect(name + '.modules', report.modules, modules)
  expect(name + '.cases', report.cases, cases)
  expect(name + '.runs', report.runs, cases * targets)
  expect(name + '.viewChecks', report.viewChecks, views * targets)
}

async function compareAssets(dir, files, modules, build, kit) {
  const assets = tree(join(dir, 'dist/kkwari'))
  await references(assets, 'dist')
  // Print Club uses only the session adapter. Independently check the exact
  // bootstrap as well as every byte of the original Worker from the archive.
  const bootstrap = Buffer.from("\ninstallWorker({session: () => import('./session.mjs')})\n")
  for (const [name, data] of assets) {
    if (['.kkwari-build', 'binding.mjs', 'index.d.mts', 'engine.wasm'].includes(name)) continue
    const from = name === 'LICENSE' ? name : name === 'controller.d.mts' ? 'adapters/' + name : name.includes('/') ? name : sdkRoot + name
    const source = kit.get(from)
    const expected = name === 'worker.mjs' && source ? Buffer.concat([source, bootstrap]) : source
    requireThat(expected?.equals(data), 'RESULT_MISMATCH', 'dist/kkwari/' + name)
  }
  requireThat(assets.get('LICENSE')?.equals(files.get('LICENSE')), 'RESULT_MISMATCH', 'LICENSE')
  const bytes = assets.get('engine.wasm')
  const binding = JSON.parse(String(assets.get('binding.mjs')).replace(/^export default /, ''))
  expect('binding.modules', binding.modules, modules)
  expect('binding.host', binding.host, JSON.parse(files.get('host.json')))
  expect('binding.reads', binding.reads, undefined)
  expect('binding.wireId', binding.wireId, build.wireId)
  expect('build.entry', build.entry, 'dist/kkwari/index.mjs')
  expect('build.types', build.types, 'dist/kkwari/index.d.mts')
  for (const name of ['index.mjs', 'worker.mjs', 'index.d.mts'])
    requireThat(assets.get(name)?.length, 'RESULT_MISMATCH', name)
  requireThat(bytes && WebAssembly.validate(bytes), 'RESULT_MISMATCH', 'engine.wasm')
  expect('build.wasmBytes', build.wasmBytes, bytes.length)
  expect('build.wasmSha256', build.wasmSha256, sha(bytes))
  expect('binding.wasmSha256', binding.wasmSha256, build.wasmSha256)
}

async function assemble(dir, files, data, kit) {
  await references(kit, 'kit')
  for (const [name, bytes] of [...files, [vendor, data]]) {
    const file = join(dir, name)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, bytes, { flag: 'wx' })
  }
  const scratch = mkdtempSync(join(dir, '.tools-'))
  // npm run adds checkout tools to PATH. Do not use them to prove independence.
  const paths = process.env.PATH.split(delimiter).filter(p =>
    isAbsolute(p) && !inside(repo, p) && !p.split(sep).includes('node_modules'))
  const env = {
    PATH: [dirname(process.execPath), ...paths].join(delimiter), HOME: homedir(), TMPDIR: scratch,
    GOWORK: 'off', GOENV: 'off', GOFLAGS: '-mod=readonly -buildvcs=false', GOTOOLCHAIN: 'local',
  }
  for (const key of ['CARGO_HOME', 'RUSTUP_HOME', 'CARGO_NET_OFFLINE', 'GOMODCACHE', 'GOPROXY'])
    if (process.env[key]) env[key] = process.env[key]
  const installed = install(dir, data, kit, env)
  // The init child inherits these options as a space-separated string. Both
  // processes start in the copy, so '.' also works for paths with spaces.
  run(dir, process.execPath, ['--permission', '--allow-child-process', '--allow-fs-read=.',
    '--allow-fs-write=.', 'setup.mjs'], env, 'setup.mjs')
  const modules = verifySource(dir, files, scratch)
  checkBuildParents(join(dir, 'engine'))
  const cli = name => {
    const report = run(dir, installed(), [name, '--brief'], env, 'kkwari ' + name)
    compareReport(files, modules, name, report)
    return report
  }
  const check = cli('check')
  const build = cli('build')
  run(join(dir, 'server'), 'go', ['build', '-trimpath', '-o', '../club', '.'], env, 'go build')
  rmSync(scratch, { recursive: true })
  installed()
  verifySource(dir, files)
  await compareAssets(dir, files, modules, build, kit)
  const go = ordinary(join(dir, 'club'))
  return {
    ok: true, location: dir, archive: { version, bytes: data.length, sha256: sha(data) },
    sourceFiles: files.size, check, build, go: { bytes: go.length, sha256: sha(go) },
  }
}

async function main() {
  const args = options()
  const app = direct(args.app, 'SOURCE_PATH')
  const dir = createOutput(args.output, app)
  const owner = stat(dir)
  try {
    const files = await source(app)
    const archive = direct(args.archive, 'SOURCE_PATH')
    const data = ordinary(archive)
    const result = await assemble(dir, files, data, packageFiles(data))
    requireThat(data.equals(ordinary(archive)) && same(files, tree(app, sourcePath)), 'SOURCE_MISMATCH', 'inputs')
    return result
  } catch (error) {
    const current = stat(dir)
    if (current?.ino === owner.ino && current.dev === owner.dev) rmSync(dir, { recursive: true, force: true })
    throw error
  }
}

if (parentPort && workerData?.clubSources) {
  parentPort.postMessage(inspect(workerData.clubSources))
} else {
  try {
    console.log(JSON.stringify(await main()))
  } catch (error) {
    const diagnostic = error.diagnostic ?? { code: error.code ?? 'INVALID_INPUT', detail: error.message }
    console.log(JSON.stringify({ ok: false, error: diagnostic }))
    process.exitCode = 1
  }
}
