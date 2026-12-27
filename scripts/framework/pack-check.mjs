// Run against a fresh staging directory. Parse the ESM graph without
// evaluating the CLI, running application code, or resolving a parent install.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import { dirname, join } from 'node:path'
import { version } from './release.mjs'
import { SourceTextModule } from 'node:vm'

const files = new Set(readdirSync('.', { recursive: true, withFileTypes: true })
  .filter(item => item.isFile()).map(item => join(item.parentPath, item.name)))
const text = name => readFileSync(name, 'utf8')
const pkg = JSON.parse(text('package.json'))
assert.equal(pkg.name, 'kkwari', 'package name')
assert.equal(pkg.version, version, 'version')
assert.equal(pkg.private, true, 'private must be true')
assert.equal(pkg.license, 'MIT', 'license')
assert.equal(pkg.author, 'kkwari contributors', 'author')
assert.equal(createHash('sha256').update(text('LICENSE')).digest('hex'),
  '191c2ed48b6977ef03dbc43b70c8921fb2c215950ccc10fae850ef9667a57733', 'Complete MIT license terms')
// These two manifests are copied into every new app. Check the exact inputs
// being packed without invoking Cargo or resolving dependencies in the checkout.
const locked = text('Cargo.lock').split('[[package]]')
for (const [file, name] of [['engine/Cargo.toml', 'kkwari-engine'], ['engine/compiler/Cargo.toml', 'kkwari-compiler']]) {
  const manifest = text(file)
  assert.match(manifest, /^license = "MIT"$/m)
  const field = (section, key) => section.match(new RegExp('^' + key + ' = "([^"]+)"$', 'm'))?.[1]
  const header = manifest.split('[package]')[1]?.split('[')[0] ?? ''
  assert.equal(field(header, 'name'), name, file)
  assert.equal(field(header, 'version'), version, 'Rust package version in ' + file)
  const entries = locked.filter(entry => field(entry, 'name') === name)
  assert.deepEqual(entries.map(entry => field(entry, 'version')), [version], 'Rust package version in Cargo.lock for ' + name)
}
assert.match(text('AGENTS.md'), /kkwari context/)
assert.equal(pkg.type, 'module', 'type')
const bin = typeof pkg.bin === 'string' ? { kkwari: pkg.bin } : pkg.bin
assert.deepEqual(Object.keys(bin ?? {}), ['kkwari'], 'bin')
assert.equal(bin.kkwari.replace(/^\.\//, ''), 'packages/kkwari/bin.mjs', 'bin path')
assert.ok(text('packages/kkwari/bin.mjs').startsWith('#!/usr/bin/env node\n'), 'bin shebang')
// npm 11.6.2 reclassified even a direct application dependency when the
// CLI also declared it as an optional peer. Only UI adapters may import it.
for (const field of ['scripts', 'dependencies', 'optionalDependencies', 'devDependencies',
  'bundleDependencies', 'bundledDependencies', 'peerDependencies', 'peerDependenciesMeta']) {
  const value = pkg[field]
  assert.ok(value === undefined || (value && typeof value === 'object' && !Object.keys(value).length), field)
}

function target(path) {
  if (typeof path === 'string') {
    assert.ok(path.startsWith('./') && files.has(path.slice(2)), 'Missing package export ' + path)
  } else {
    assert.ok(path && typeof path === 'object' && Object.keys(path).length, 'Missing package export')
    for (const child of Object.values(path)) target(child)
  }
}
assert.deepEqual(Object.keys(pkg.exports ?? {}).sort(), ['.', './react', './vue'], 'Unexpected public exports')
target(pkg.exports)
for (const field of ['main', 'types', 'module']) {
  if (pkg[field]) target('./' + pkg[field].replace(/^\.\//, ''))
}

const graph = new Map()
for (const name of files) {
  if (name.endsWith('.d.mts')) {
    // TypeScript maps a relative .mjs type import to a sibling .d.mts.
    // No runtime .mjs is needed for a declaration-only module.
    for (const [, specifier] of text(name).matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const target = join(dirname(name), specifier).replace(/\.mjs$/, '.d.mts')
      assert.ok(files.has(target), 'Unshipped declaration ' + name + ' -> ' + specifier)
    }
  }
  if (!name.endsWith('.mjs')) continue
  const mod = new SourceTextModule(text(name), { identifier: name })
  const sdk = dirname(name) === 'packages/kkwari/sdk'
  const imports = []
  graph.set(name, imports)
  for (const specifier of mod.dependencySpecifiers) {
    if (isBuiltin(specifier)) continue
    if (['react', 'vue'].includes(specifier) && name === 'adapters/' + specifier + '.mjs') continue
    // SDK sources are copied to the app's dist/kkwari root. Only the
    // per-app binding is generated. Shared modules come from the tar root.
    if (sdk && specifier === './binding.mjs') continue
    const base = sdk && /^\.\/(runtime|adapters)\//.test(specifier) ? '.' : dirname(name)
    assert.ok(/^\.{1,2}\//.test(specifier) && files.has(join(base, specifier)),
      'Unshipped import ' + name + ' -> ' + specifier)
    imports.push(join(base, specifier))
  }
}
// Follow static imports from the public entries, staged browser sources
// and lazy CLI checks. An isolated module or cycle must not enter the tarball
// merely because it was added to files.txt.
const reachable = new Set([
  'packages/kkwari/bin.mjs', 'packages/kkwari/api.mjs', 'adapters/react.mjs', 'adapters/vue.mjs',
  'packages/kkwari/sdk/index.mjs', 'packages/kkwari/sdk/worker.mjs',
  'packages/kkwari/sdk/session.mjs', 'packages/kkwari/sdk/reads.mjs',
  'packages/kkwari/web.mjs', 'node/checker.mjs', 'node/view-cases.mjs', 'node/views.mjs',
])
for (const name of reachable) {
  assert.ok(graph.has(name), 'Missing module ' + name)
  for (const child of graph.get(name)) reachable.add(child)
}
for (const name of graph.keys()) assert.ok(reachable.has(name), 'Unused package module ' + name)
assert.ok(!files.has('engine/build.rs'), 'Development driver engine/build.rs must stay outside the package')

for (const name of ['AGENTS.md', 'README.md', 'README.ko.md', 'HOST.md', 'HOST.ko.md']) {
  for (const [, link] of text(name).matchAll(/\]\(<?([^>\s)]+)>?\)/g)) {
    if (/^(?:https?:|mailto:|#)/.test(link)) continue
    const path = decodeURIComponent(link.split('#')[0]).replace(/^\.\//, '')
    assert.ok(files.has(path), 'Unshipped README link ' + name + ' -> ' + link)
  }
}
