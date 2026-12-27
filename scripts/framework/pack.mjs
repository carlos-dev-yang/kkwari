// Produce one private, local review archive from the working tree, including
// when the input is the history-free development ZIP. No npm ci or Git.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  accessSync, chmodSync, constants, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { archiveName as filename } from './release.mjs'
import { dirname, join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')
const bin = 'packages/kkwari/bin.mjs'
const metadata = new Map([
  ['packages/kkwari/manifest.json', 'package.json'],
  ['packages/kkwari/AGENTS.md', 'AGENTS.md'],
  ['packages/kkwari/README.md', 'README.md'],
  ['packages/kkwari/README.ko.md', 'README.ko.md'],
  ['packages/kkwari/HOST.md', 'HOST.md'],
  ['packages/kkwari/HOST.ko.md', 'HOST.ko.md'],
])
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const json = path => JSON.parse(readFileSync(path, 'utf8'))

function input(name) {
  const file = join(root, name)
  const stat = lstatSync(file)
  assert.ok(stat.isFile() && stat.nlink === 1 && realpathSync.native(file) === file,
    'Expected an ordinary source file: ' + name)
  return readFileSync(file)
}

function stage(dir) {
  const inventory = []
  const seen = new Set()
  for (const row of input('scripts/framework/files.txt').toString('utf8').split('\n')) {
    if (!row.trim() || row.startsWith('#')) continue
    const [folder, ...names] = row.trim().split(/\s+/)
    assert.ok(names.length && (folder === '.' || /^[\w-]+(?:\/[\w-]+)*$/.test(folder)), row)
    for (const name of names) {
      if (folder !== '.' || name !== 'LICENSE') assert.match(name, /^[\w-]+(?:\.[\w-]+)+$/)
      const source = join(folder, name)
      const path = metadata.get(source) ?? source
      assert.ok(!seen.has(path.toLowerCase()), 'Duplicate file ' + path)
      seen.add(path.toLowerCase())
      const data = input(source)
      const target = join(dir, path)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, data, { flag: 'wx' })
      const mode = path === bin ? 0o755 : 0o644
      chmodSync(target, mode)
      inventory.push({ path, source, bytes: data.length, sha256: hash(data), mode })
    }
  }
  return inventory.sort((a, b) => a.path < b.path ? -1 : 1)
}

// Compare npm's archive listing AND every byte installed in an independent
// app. Verify the generated launcher, without running it or any lifecycle.
function verify(app, report, inventory) {
  const names = inventory.map(item => item.path)
  const entries = new Map(report.files.map(entry => [entry.path, entry]))
  assert.equal(report.files.length, names.length, 'Unexpected archive files')
  for (const { path, bytes, mode } of inventory) {
    const entry = entries.get(path)
    assert.ok(entry && entry.size === bytes && entry.mode === mode, 'Unexpected archive entry ' + path)
  }
  const manifest = json(join(app, 'package.json'))
  assert.ok(manifest.devDependencies?.kkwari?.startsWith('file:'), 'Expected a local devDependency')
  const lock = json(join(app, 'package-lock.json'))
  assert.deepEqual(Object.keys(lock.packages).sort(), ['', 'node_modules/kkwari'], 'Unexpected dependencies')
  const dir = join(app, 'node_modules/kkwari')
  const consumer = createRequire(join(app, 'package.json'))
  const pkg = json(join(dir, 'package.json'))
  for (const [key, target] of [
    ['.', 'packages/kkwari/api'], ['./react', 'adapters/react'], ['./vue', 'adapters/vue'],
  ]) {
    const name = 'kkwari' + key.slice(1)
    assert.equal(consumer.resolve(name), realpathSync(join(dir, target + '.mjs')), name)
    assert.equal(pkg.exports[key].types, './' + target + '.d.mts', name + ' types')
  }
  const installed = []
  for (const item of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (item.isDirectory()) continue
    assert.ok(item.isFile(), 'Unexpected installed link ' + item.name)
    installed.push(join(item.parentPath, item.name).slice(dir.length + 1))
  }
  assert.deepEqual(installed.sort(), names, 'Unexpected installed files')
  for (const item of inventory) {
    const path = join(dir, item.path)
    assert.equal(hash(readFileSync(path)), item.sha256, item.path)
    assert.equal(Boolean(lstatSync(path).mode & 0o111), item.path === bin, 'Executable bit: ' + item.path)
  }
  const launcher = join(app, 'node_modules/.bin/kkwari')
  assert.equal(realpathSync(launcher), realpathSync(join(dir, bin)))
  accessSync(launcher, constants.X_OK)
}

function assemble(temp) {
  const src = join(temp, 'source')
  const app = join(temp, 'app')
  const inventory = stage(src)
  // Inherit no registry credentials, npm settings, NODE_PATH or loaders.
  const env = {
    PATH: process.env.PATH, HOME: temp, TMPDIR: temp,
    npm_config_userconfig: join(temp, 'user.npmrc'),
    npm_config_globalconfig: join(temp, 'global.npmrc'),
    npm_config_cache: join(temp, 'cache'),
    npm_config_update_notifier: 'false',
  }
  execFileSync(process.execPath, ['--experimental-vm-modules', '--no-warnings',
    join(import.meta.dirname, 'pack-check.mjs')], { cwd: src, env })
  const npm = (cwd, ...args) => execFileSync('npm', [
    ...args, '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--workspaces=false',
  ], { cwd, encoding: 'utf8', env, timeout: 60000 })
  const [report] = JSON.parse(npm(src, 'pack', '--json', '--pack-destination', temp))
  assert.equal(report.filename, filename)
  const archive = readFileSync(join(temp, filename))
  assert.equal(report.integrity, 'sha512-' + createHash('sha512').update(archive).digest('base64'))
  mkdirSync(app)
  writeFileSync(join(app, 'package.json'), '{"name":"consumer","private":true}\n')
  npm(app, 'install', '--save-dev', '../' + filename)
  verify(app, report, inventory)
  return { archive, inventory }
}

function writeArchive(bytes) {
  let dir = root
  for (const part of ['dist', 'framework']) {
    dir = join(dir, part)
    if (!lstatSync(dir, { throwIfNoEntry: false })) mkdirSync(dir)
    assert.ok(lstatSync(dir).isDirectory() && realpathSync.native(dir) === dir,
      'OUTPUT_CONFLICT: Expected an ordinary output directory: ' + dir)
  }
  const file = join(dir, filename)
  const owner = join(dir, '.' + filename + '.owner')
  const stamp = data => 'kkwari.pack/1 ' + hash(data) + '\n'
  const conflict = 'OUTPUT_CONFLICT: Move unrecognized or edited files before packing: ' + file + ', ' + owner
  function output(path) {
    const stat = lstatSync(path, { throwIfNoEntry: false })
    assert.ok(!stat || (stat.isFile() && stat.nlink === 1 && realpathSync.native(path) === path),
      'OUTPUT_CONFLICT: Expected an ordinary output file: ' + path)
    return stat
  }
  // Serialize only the final comparison and replacement. Never remove a
  // pre-existing directory if another writer has already claimed it.
  const pending = join(dir, '.' + filename + '.pending')
  mkdirSync(pending)
  try {
    const prior = output(file)
    const receipt = output(owner)
    const next = stamp(bytes)
    assert.ok(!receipt || receipt.size === next.length, conflict)
    const saved = receipt && readFileSync(owner, 'utf8')
    // Moving the generated tarball away leaves a valid, reusable receipt.
    assert.ok(saved === undefined || /^kkwari\.pack\/1 [0-9a-f]{64}\n$/.test(saved), conflict)
    assert.ok(!prior || (saved && saved === stamp(readFileSync(file))), conflict)
    if (prior && saved === next) return file
    writeFileSync(join(pending, filename), bytes)
    writeFileSync(join(pending, 'owner'), next)
    renameSync(join(pending, 'owner'), owner)
    try {
      renameSync(join(pending, filename), file)
    } catch (error) {
      if (saved) writeFileSync(owner, saved)
      else rmSync(owner)
      throw error
    }
  } finally {
    rmSync(pending, { recursive: true, force: true })
  }
  return file
}

const brief = process.argv[2] === '--brief'
assert.ok(process.argv.length === (brief ? 3 : 2), 'Usage: node scripts/framework/pack.mjs [--brief]')
const temp = mkdtempSync(join(tmpdir(), 'kkwari-pack-'))
let result
try {
  result = assemble(temp)
} finally {
  rmSync(temp, { recursive: true, force: true })
}
const { archive, inventory } = result
const file = writeArchive(archive)
console.log(JSON.stringify({
  ok: true, file, bytes: archive.length, sha256: hash(archive), reviewOnly: true, release: 'blocked',
  files: inventory.length, ...(brief ? {} : { inventory }),
}))
