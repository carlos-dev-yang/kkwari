import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'

const repo = resolve(import.meta.dirname, '../../..')
const text = (path) => readFileSync(path, 'utf8')
const npm = (cwd, ...args) =>
  execFileSync('npm', [...args, '--offline', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd })

function put(path, content) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}

// Only the installed inputs used by Cargo. The complete CLI package has its
// own acceptance test. No example features or target directory here.
function pack(work) {
  const stage = join(work, 'package')
  put(join(stage, 'package.json'), JSON.stringify({ name: 'kkwari', version: '0.1.0', private: true }))
  for (const source of [
    'Cargo.lock',
    'engine/Cargo.toml',
    'engine/src',
    'engine/compiler',
  ])
    cpSync(join(repo, source), join(stage, source), { recursive: true })
  cpSync(join(repo, 'packages/kkwari/cargo.mjs'), join(stage, 'cargo.mjs'))
  const [{ filename }] = JSON.parse(npm(stage, 'pack', '--json'))
  return join(stage, filename)
}

async function install(tarball, app) {
  put(join(app, 'package.json'), '{"name":"independent-app","private":true}')
  npm(app, 'install', '--save-dev', tarball)
  const pkg = join(app, 'node_modules/kkwari')
  assert.equal(existsSync(join(pkg, 'engine/features')), false)
  assert.equal(existsSync(join(pkg, 'engine/build.rs')), false)
  const { cargoFiles, compile } = await import(pathToFileURL(join(pkg, 'cargo.mjs')))
  const sources = cargoFiles()
  for (const [name, data] of Object.entries(sources)) put(join(app, 'engine', name), data)
  assert.equal(existsSync(join(app, 'engine/src')), false)
  assert.equal(existsSync(join(app, 'engine/published')), true)
  const manifest = join(app, 'engine/Cargo.toml')
  const defaults = text(manifest)
  assert.match(defaults, /\[profile\.dev\]\ndebug = 0\nincremental = false/)
  assert.match(defaults, /\[profile\.release\]\nopt-level = "s"\nstrip = "symbols"/)
  // The app can opt back in. Building must keep this choice intact.
  put(manifest, defaults.replace('incremental = false', 'incremental = true'))
  return compile
}

function feature(engine, id, template = 'template') {
  for (const file of ['contract.json', 'mod.rs']) {
    const src = text(join(repo, 'scripts', template, file))
    put(join(engine, 'features', id, file), src.replaceAll('__feature__', id)
      .replaceAll('__Feature__', id[0].toUpperCase() + id.slice(1)))
  }
}

function rejected(action, expected) {
  assert.throws(action, (error) => {
    assert.partialDeepStrictEqual(error.diagnostic, expected)
    return true
  })
}

function describe(binary) {
  assert.ok(isAbsolute(binary))
  return JSON.parse(execFileSync(binary, ['--describe']))
}

function instance(module) {
  const wasm = new WebAssembly.Instance(module).exports
  return (event) => {
    const data = Buffer.from(JSON.stringify(event))
    const ptr = wasm.reserve(data.length)
    new Uint8Array(wasm.memory.buffer, ptr, data.length).set(data)
    const out = wasm.exchange()
    return JSON.parse(Buffer.from(wasm.memory.buffer, out, wasm.length()))
  }
}

// Independent expectations, including an invalid command with no state
// change and a transport failure that must not publish an item.
function exercise(bytes, wireId, expectedCount = 7) {
  assert.ok(Buffer.isBuffer(bytes))
  const code = new WebAssembly.Module(bytes)
  assert.deepEqual(WebAssembly.Module.imports(code), [])
  const meter = instance(code)
  const stock = instance(code)
  const bind = (module) => ({
    type: 'bind',
    module,
    generation: 'g1',
    scope: 'public',
    grants: [],
    lang: 'en',
    wireId,
    profile: { protocol: 1, schema: 1, api: 1, state: 1, writes: true },
  })
  const incompatible = bind('meter')
  incompatible.profile.protocol = 2
  assert.deepEqual(meter(incompatible), { error: 'INCOMPATIBLE' })
  const first = meter(bind('meter')).frame.view
  assert.equal(first.protocol, 'kkwari.view/1')
  assert.equal(first.stamp.contract, 'kkwari/1.1.1.1/rw')
  const other = stock(bind('stock')).frame.view
  assert.deepEqual(first.actions, ['meter.add'])
  assert.deepEqual(other.actions, ['stock.read'])
  const read = stock({
    type: 'dispatch',
    action: 'stock.read',
    stamp: other.stamp,
    input: { itemId: 'ink' },
  }).frame
  assert.deepEqual(read.effect, { action: 'stock.read', input: { itemId: 'ink' }, ticket: 2, afterMs: 0 })
  const add = (amount) =>
    meter({ type: 'dispatch', action: 'meter.add', stamp: first.stamp, input: { amount } })
  assert.deepEqual(add(0), { error: 'INVALID_INPUT' })
  const count = add(7).frame.view
  assert.equal(count.phase, 'counted')
  assert.deepEqual(count.rows, [{ meterCount: expectedCount }])
  const failed = stock({
    type: 'settle',
    stamp: read.view.stamp,
    ticket: 2,
    response: { kind: 'failure', code: 'TRANSPORT' },
  }).frame
  assert.equal(failed.view.phase, 'unavailable')
  assert.equal(failed.view.code, 'TRANSPORT')
  assert.deepEqual(failed.view.actions, ['stock.read'])
  assert.deepEqual(failed.view.rows, [])
  assert.equal(failed.effect, undefined)
}

// Separate source roots and targets. Build meter alone first here, while
// the other app starts its Wasm build with both workflows already present.
async function compareRoots(work, tarball, combined, wireId) {
  const other = join(work, 'x')
  const engine = join(other, 'engine')
  const compile = await install(tarball, other)
  const wasm = () => compile(other, { wasm: true })
  feature(engine, 'meter')
  const handler = join(engine, 'features/meter/mod.rs')
  const stamp = new Date('2020-01-01T00:00:00Z')
  const original = text(handler)
  const save = (value) => {
    assert.equal(Buffer.byteLength(value), Buffer.byteLength(original))
    put(handler, value)
    utimesSync(handler, stamp, stamp)
  }
  save(original)
  assert.ok(!wasm().bytes.equals(combined))
  feature(engine, 'stock', 'template-api')
  const added = wasm()
  assert.ok(added.bytes.equals(combined), 'app path or build order changed the Wasm')
  assert.equal(wasm().rebuilt, false)
  // A rule-only edit preserves the wire ID. It must change live behavior.
  save(original.replace('    self.count += amount;', 'self.count += amount + 1;'))
  const changed = wasm()
  assert.ok(!changed.bytes.equals(combined))
  exercise(changed.bytes, wireId, 8)
  save(original)
  assert.ok(wasm().bytes.equals(combined), 'restoring the same sources must reproduce the same Wasm')
}

test('a user-owned Cargo package builds outside the repository and follows its own inputs', async (t) => {
  const work = mkdtempSync(join(tmpdir(), 'kkwari cargo '))
  t.after(() => rmSync(work, { recursive: true, force: true }))
  const app = join(work, 'my app 꽈리')
  const engine = join(app, 'engine')
  const workspace = '[workspace]\nmembers = []\nresolver = "3"\n\n[profile.dev]\nopt-level = 1\n'
  put(join(work, 'Cargo.toml'), workspace)
  const tarball = pack(work)
  const compile = await install(tarball, app)
  rejected(() => compile('.'), { code: 'INVALID_PROJECT' })
  rejected(() => compile(work), { code: 'MISSING_ENGINE', file: 'engine/Cargo.toml' })
  const manifest = join(engine, 'Cargo.toml')
  const lock = join(engine, 'Cargo.lock')
  const locked = text(lock)
  const setting = text(manifest)
  const target = join(app, '.kkwari/target')
  const cargo = (cwd, ...args) =>
    execFileSync('cargo', args, {
      cwd,
      encoding: 'utf8',
      env: {
        ...process.env,
        CARGO_TARGET_DIR: target,
        KKWARI_APP_ONLY: 'stock',
        KKWARI_RELEASE: 'ambient',
      },
    })
  mkdirSync(join(engine, 'features'), { recursive: true })
  rejected(() => compile(app), { code: 'NO_MODULES' })
  feature(engine, 'meter')
  const full = () => compile(app)
  const focused = () => compile(app, { id: 'meter' })
  const modules = (built) => Object.keys(describe(built.binary).modules)
  const initial = full()
  assert.deepEqual(modules(initial), ['meter'])
  assert.equal(initial.rebuilt, true)
  assert.ok(Number.isInteger(initial.buildMs) && initial.buildMs >= 0)
  assert.match(text(join(target, 'CACHEDIR.TAG')), /^Signature: 8a477f597d28d172789f06886806bc55/)
  assert.equal(full().rebuilt, false)
  await t.test('an unmarked Cargo target blocks the build without modifying user files', () => {
    const saved = target + '-saved'
    renameSync(target, saved)
    put(join(target, 'keep'), 'user data')
    try {
      rejected(full, { code: 'CACHE_CONFLICT', path: '.kkwari/target' })
      assert.deepEqual(readdirSync(target), ['keep'])
      assert.equal(text(join(target, 'keep')), 'user data')
    } finally {
      rmSync(target, { recursive: true, force: true })
      renameSync(saved, target)
    }
  })
  feature(engine, 'stock', 'template-api')
  assert.deepEqual(modules(full()), ['meter', 'stock'])
  cargo(engine, 'test', '--workspace', '--locked')
  cargo(engine, 'build', '--locked')
  const direct = JSON.parse(cargo(engine, 'run', '--locked', '--', '--describe'))
  assert.deepEqual(Object.keys(direct.modules), ['meter', 'stock'])
  assert.equal(direct.engineVersion, '0.1.0')
  assert.deepEqual(direct.profiles, [
    { id: 'kkwari/1.1.1.1/rw', profile: { protocol: 1, schema: 1, api: 1, state: 1, writes: true } },
    { id: 'kkwari/1.1.1.1/r', profile: { protocol: 1, schema: 1, api: 1, state: 1, writes: false } },
  ])
  const host = join(app, 'rust host')
  put(
    join(host, 'Cargo.toml'),
    [
      '[package]',
      'name = "host"',
      'version = "1.0.0"',
      'edition = "2024"',
      '[workspace]',
      '[dependencies]',
      'kkwari-engine = { path = "../engine" }',
      '[profile.dev]',
      'debug = 0',
    ].join('\n'),
  )
  put(
    join(host, 'src/main.rs'),
    `use kkwari_engine::{ACTIVE, Action, Engine, Event, Scope};
fn main() {
    let mut engine = Engine::default();
    let opened = engine.step(Event::Open {
        generation: "host".into(), scope: Scope::Public, profile: ACTIVE, wire_id: None,
    }).unwrap().unwrap();
    assert!(opened.view.actions.contains(&Action::MeterAdd));
    assert!(opened.view.actions.contains(&Action::StockRead));
    assert!(!opened.view.actions.contains(&Action::MeterClear));
}`,
  )
  cargo(host, 'run')

  const { bytes } = compile(app, { wasm: true })
  assert.equal(bytes.includes(Buffer.from(app)), false)
  exercise(bytes, direct.wireId)
  await compareRoots(work, tarball, bytes, direct.wireId)
  const first = focused()
  assert.deepEqual(modules(first), ['meter'])
  assert.equal(focused().rebuilt, false)
  const config = join(app, '.cargo/config.toml')
  put(config, '[env]\nKKWARI_APP_ONLY = { value = "stock", force = true }\n')
  rejected(focused, { code: 'UNEXPECTED_MODULE', expected: ['meter'], actual: ['stock'] })
  put(config, '[build]\ntarget = "wasm32-unknown-unknown"\n')
  const stock = compile(app, { id: 'stock' })
  assert.deepEqual(modules(stock), ['stock'])
  assert.deepEqual(modules(first), ['meter'])
  const targetFlags = '[target.wasm32-unknown-unknown]\nrustflags = ["-C", "opt-level=s"]\n'
  put(config, targetFlags)
  const one = compile(app, { wasm: true, id: 'meter' })
  assert.equal(text(config), targetFlags)
  rmSync(config)
  const open = instance(new WebAssembly.Module(one.bytes))({
    type: 'open',
    generation: 'single',
    scope: 'public',
    wireId: describe(first.binary).wireId,
    profile: { protocol: 1, schema: 1, api: 1, state: 1, writes: true },
  })
  assert.deepEqual(open.frame.view.actions, ['meter.add'])
  rejected(() => compile(app, { id: '../meter' }), { code: 'INVALID_MODULE' })
  rejected(() => compile(app, { id: 'absent' }), { code: 'UNKNOWN_MODULE' })

  const stockFile = 'engine/features/stock/contract.json'
  const stockContract = text(join(app, stockFile))
  assert.deepEqual(modules(focused()), ['meter'])
  put(join(app, stockFile), '{"version":1,"\\u0076ersion":2}')
  rejected(full, { code: 'DUPLICATE_KEY', file: stockFile, path: '$.version', actual: 'duplicate' })
  assert.equal(focused().rebuilt, false)
  rmSync(join(engine, 'features/stock'), { recursive: true })
  assert.deepEqual(modules(full()), ['meter'])
  await t.test('a complete build accounts for baselines outside the remaining feature tree', async () => {
    const { cargoInputs } = await import(pathToFileURL(join(app, 'node_modules/kkwari/cargo.mjs')))
    const all = cargoInputs(app)
    const single = cargoInputs(app, { id: 'meter' })
    const published = join(engine, 'published')
    const missing = join(published, 'stock.json')
    const stamp = new Date('2020-01-01T00:00:00Z')
    put(missing, stockContract)
    // Adding a baseline during a check must invalidate its input snapshot
    // even if a checkout preserved both the file and directory timestamps.
    for (const path of [missing, published]) utimesSync(path, stamp, stamp)
    rejected(all.ensureCurrent, { code: 'SOURCE_CHANGED' })
    single.ensureCurrent()
    assert.deepEqual(modules(focused()), ['meter'])
    rejected(full, { code: 'MISSING_PUBLISHED_MODULE', file: stockFile })
    rejected(() => compile(app, { wasm: true }), { code: 'MISSING_PUBLISHED_MODULE', file: stockFile })
    rmSync(missing)
    assert.deepEqual(modules(full()), ['meter'])
  })
  const meterFile = 'engine/features/meter/contract.json'
  const contract = text(join(app, meterFile))
  const baseline = join(engine, 'published/meter.json')
  rmSync(join(engine, 'published'), { recursive: true })
  assert.deepEqual(modules(full()), ['meter'])
  const newer = JSON.parse(contract)
  newer.version++
  put(baseline, JSON.stringify(newer))
  rejected(focused, { code: 'VERSION_ROLLBACK', file: meterFile, path: '$.version' })
  rejected(full, { code: 'VERSION_ROLLBACK', file: meterFile })
  put(baseline, contract)
  assert.deepEqual(modules(focused()), ['meter'])
  put(join(app, meterFile), contract.replace('Total', 'Changed'))
  rejected(focused, { code: 'VERSION_REQUIRED', path: '$.view.columns[0].en' })
  rmSync(baseline)
  assert.deepEqual(modules(focused()), ['meter'])
  const extra = 'engine/features/meter/nested/late file.rs'
  put(join(app, extra), '// new source\nuse std::env;\n')
  rejected(focused, { code: 'AMBIENT_INPUT', file: extra, line: 2 })
  rmSync(join(app, extra))
  const handler = 'engine/features/meter/mod.rs'
  const code = text(join(app, handler))
  put(join(app, handler), code.replace('self.count += amount;', 'self.count += "invalid";'))
  rejected(focused, { code: 'E0277', file: handler })
  put(join(app, handler), code)
  assert.deepEqual(modules(focused()), ['meter'])
  // Focused compilation must still check a cross-feature import, including
  // later changes to rules.rs when its owner is outside the selected set.
  const imported = 'engine/features/stock/rules.rs'
  put(join(app, imported), 'pub fn amount(n: u32) -> u32 { n }')
  put(join(app, meterFile), JSON.stringify({ ...JSON.parse(contract), imports: ['stock'] }))
  put(join(app, handler), code.replace('+= amount;', '+= linked::stock::amount(amount);'))
  assert.deepEqual(modules(focused()), ['meter'])
  put(join(app, imported), 'use std::env;')
  rejected(focused, { code: 'AMBIENT_INPUT', file: imported, line: 1 })
  rmSync(join(app, imported))
  rejected(focused, { code: 'MISSING_RULES', path: '$.imports[0]' })
  assert.equal(text(lock), locked)
  assert.equal(text(manifest), setting)
  assert.equal(text(join(work, 'Cargo.toml')), workspace)
  assert.equal(existsSync(join(work, 'Cargo.lock')), false)
})
