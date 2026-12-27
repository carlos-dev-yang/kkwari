// Only an external installation can validate all packaging and entry points.
// Use the generic scaffold here. The browser test has an independent app.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { block } from '../../../scripts/framework/guides.mjs'

const archive = resolve(import.meta.dirname, '../../../dist/framework/kkwari-0.1.0.tgz')
const config = 'engine/reads.json'
const output = 'dist/kkwari/'
const source = 'engine/features/stock/'
const stock = {
  module: 'stock', action: 'stock.read', path: '/warehouse/available.json',
  query: { itemId: 'sku' }, reply: { itemId: 'paper.id', available: 'paper.qty' },
}
const map = (...routes) => ({ version: 1, routes })
const hosted = {
  version: 1, session: '/auth', effects: '/service',
  modules: { stock: { scope: 'review', grants: [] } },
}

test('the installed CLI compiles only unprivileged GET routes before running fixtures', async (t) => {
  const app = mkdtempSync(join(tmpdir(), 'kkwari public GET '))
  t.after(() => rmSync(app, { recursive: true, force: true, maxRetries: 3 }))
  const file = (name) => join(app, name)
  const read = (name) => readFileSync(file(name), 'utf8')
  const write = (name, data) => writeFileSync(file(name), typeof data === 'string' ? data : JSON.stringify(data))
  const binding = async (name) => (await import(pathToFileURL(file(output + 'binding.mjs')) + '?' + name)).default
  function digest() {
    const hash = createHash('sha256')
    for (const name of readdirSync(file(output), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)).sort())
      hash.update(name).update(readFileSync(name))
    return hash.digest('hex')
  }
  function cli(args, code, path) {
    const run = spawnSync(file('node_modules/.bin/kkwari'), args.split(' '), {
      cwd: app, encoding: 'utf8', timeout: 210000,
    })
    assert.ifError(run.error)
    const why = [args, run.stdout, run.stderr].join('\n').slice(0, 1800)
    assert.equal(run.status, code ? 1 : 0, why)
    const report = JSON.parse(run.stdout)
    assert.equal(report.ok, !code, why)
    if (code) assert.equal(report.error.code, code, why)
    if (path) assert.equal(report.error.path, path, why)
    return report
  }
  write('package.json', { name: 'paper', private: true })
  execFileSync('npm', ['install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--save-dev', archive], {
    cwd: app,
  })
  cli('init')
  cli('new meter')
  cli('new stock --api')
  for (const guide of ['README.md', 'README.ko.md']) {
    const sample = block(file('node_modules/kkwari/' + guide), 'json', '/warehouse/available.json')
    assert.deepEqual(JSON.parse(sample), map(stock))
  }
  const original = cli('build --brief')
  assert.equal(original.requiresEndpoint, true)
  assert.equal(existsSync(file(output + 'reads.mjs')), false)
  assert.doesNotMatch(read(output + 'worker.mjs'), /['"]\.\/(?:session|reads)\.mjs['"]/)
  const postTree = digest()
  const post = await binding('post')
  assert.match(post.buildId, /^[a-f0-9]{64}$/)
  write(config, map(stock))
  const mapped = cli('build --brief')
  assert.equal(mapped.requiresEndpoint, false)
  assert.equal(mapped.rebuilt, false)
  assert.equal(mapped.wasmSha256, original.wasmSha256)
  assert.equal(existsSync(file(output + 'reads.mjs')), true)
  assert.equal(existsSync(file(output + 'session.mjs')), false)
  assert.doesNotMatch(read(output + 'index.d.mts'), /\b(endpoint|actor|connection)\b/)
  assert.match(read(output + 'worker.mjs'), /['"]\.\/reads\.mjs['"]/)
  assert.doesNotMatch(read(output + 'worker.mjs'), /['"]\.\/session\.mjs['"]/)
  const active = await binding('active')
  assert.match(active.buildId, /^[a-f0-9]{64}$/)
  assert.notEqual(active.buildId, post.buildId)
  assert.equal(active.host, undefined)
  assert.equal(cli('build --brief').changed, false)
  const saved = digest()

  await t.test('a mapping edit updates build identity but not the engine', async () => {
    write(config, map({ ...stock, path: '/warehouse/v2/' }))
    const changed = cli('build --brief')
    assert.equal(changed.changed, true)
    assert.equal(changed.rebuilt, false)
    assert.equal(changed.wasmSha256, mapped.wasmSha256)
    const next = await binding('changed')
    assert.notEqual(next.buildId, active.buildId)
    assert.equal(next.reads['stock.read'].path, '/warehouse/v2/')
    write(config, map(stock))
    cli('build --brief')
    assert.equal(digest(), saved)
  })

  await t.test('invalid settings cannot run examples or replace the last good output', async () => {
    // Reuse this installation's freshly built Rust catalogue and decoder
    // for the spelling matrix. Run representative errors through the CLI.
    const load = (name) => import(pathToFileURL(file('node_modules/kkwari/' + name)))
    const { bindProject } = await load('node/locations.mjs')
    const { readRoutes } = await load('packages/kkwari/reads.mjs')
    const binaries = readdirSync(file('.kkwari/target'), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name === 'kkwari-native')
    assert.equal(binaries.length, 1)
    const binary = join(binaries[0].parentPath, binaries[0].name)
    bindProject(app, binary)
    const catalog = JSON.parse(execFileSync(binary, ['--describe']))
    function refuse(value, code, path, cmd) {
      if (cmd) {
        write(config, value)
        const report = cli(cmd, code, path)
        assert.equal(report.error.file, config)
        assert.deepEqual([report.cases, report.effects, report.runs], [0, 0, 0])
        return
      }
      const raw = Buffer.from(typeof value === 'string' ? value : JSON.stringify(value))
      assert.throws(() => readRoutes(raw, catalog), (error) => {
        assert.equal(error.diagnostic?.file, config)
        assert.equal(error.diagnostic.code, code)
        assert.equal(error.diagnostic.path, path)
        return true
      })
    }
    function bad(settings, code, key, cmd) {
      refuse(map({ ...stock, ...settings }), code, '$.routes[0].' + key, cmd)
    }
    refuse('{"version":1.0,"routes":[]}', 'INVALID_TYPE', '$.version', 'check stock --brief')
    refuse('{"version":1,"version":1,"routes":[]}', 'DUPLICATE_KEY', '$.version')
    refuse(JSON.stringify(map(stock)).replace('"sku"', '"sku","item\\u0049d":"sku"'),
      'DUPLICATE_KEY', '$.routes[0].query.itemId', 'check stock --brief')
    refuse({ version: '1', routes: [stock] }, 'INVALID_READS', '$.version')
    refuse(map(), 'INVALID_READS', '$.routes')
    refuse({ ...map(stock), hook: 'injected' }, 'UNKNOWN_FIELD', '$.hook')
    refuse(map(stock, stock), 'DUPLICATE_ACTION', '$.routes[1].action')
    bad({ path: '//other' }, 'INVALID_READ_PATH', 'path', 'build --brief')
    for (const path of [null, 1, false, '/', 'relative', 'http://host/read', '/a//b', '/a//', '/a/../b',
      '/a/%2f', '/a/./b', '/?q=hello', '/a#b', '/a\n', '/a\\b', '/a b', '/{term}', '/' + 'x'.repeat(256)])
      bad({ path }, 'INVALID_READ_PATH', 'path')
    for (const key of ['method', 'script', 'headers', 'credentials', 'token'])
      bad({ [key]: 'forbidden' }, 'UNKNOWN_FIELD', key)
    bad({ module: 'other' }, 'UNKNOWN_MODULE', 'module', 'check stock --brief')
    bad({ module: 'meter', action: 'meter.add' }, 'INVALID_READ', 'action', 'check --brief')
    bad({ action: 'meter.add' }, 'INVALID_READ', 'action')
    bad({ action: 'stock.bad' }, 'INVALID_READ', 'action', 'build --brief')
    cli('check meter --brief')
    bad({ query: null }, 'INVALID_TYPE', 'query')
    bad({ query: {} }, 'MISSING_FIELD', 'query.itemId')
    bad({ query: { itemId: 'sku', other: 'ignored' } }, 'UNKNOWN_FIELD', 'query.other')
    for (const name of [true, {}, '', 'sku&query', '#path', 'a=b', 'x[]'])
      bad({ query: { itemId: name } }, 'INVALID_PARAMETER', 'query.itemId')
    bad({ reply: { available: 'qty' } }, 'MISSING_FIELD', 'reply.itemId')
    bad({ reply: { ...stock.reply, user: 'name' } }, 'UNKNOWN_FIELD', 'reply.user')
    for (const source of [1, null, [], 'a..b', 'x[1]', 'eval()', '$', 'a * b'])
      bad({ reply: { ...stock.reply, available: source } }, 'INVALID_SELECTOR', 'reply.available')
    for (const itemId of ['paper.qty', 'paper', 'paper.qty.id'])
      bad({ reply: { ...stock.reply, itemId } }, 'DUPLICATE_SELECTOR', 'reply.itemId')
    write('engine/host.json', hosted)
    bad({}, 'HOSTED_MODULE', 'module', 'build --brief')
    rmSync(file('engine/host.json'))
    assert.equal(digest(), saved)
  })

  await t.test('no privileged read, linked settings file or mid-check edit can slip in', () => {
    write(config, map(stock))
    const contract = source + 'contract.json'
    const prior = read(contract)
    const elevated = JSON.parse(prior)
    elevated.view.grants = ['reader']
    elevated.commands[0].grant = 'reader'
    elevated.commands[0].scopes = ['review']
    write(contract, elevated)
    cli('build --brief', 'INVALID_READ', '$.routes[0].action')
    write(contract, prior)
    rmSync(file(config))
    symlinkSync('features/stock/contract.json', file(config))
    cli('check stock --brief', 'INVALID_SOURCE_PATH')
    rmSync(file(config))
    const fixture = source + 'fixture.json'
    const records = read(fixture)
    rmSync(file(fixture))
    write(source + 'fixture.mjs',
      "import { writeFileSync } from 'node:fs'\nwriteFileSync('engine/reads.json', '{}')\nthrow Error('changed')")
    write(config, map(stock))
    cli('build --brief', 'SOURCE_CHANGED')
    rmSync(file(source + 'fixture.mjs'))
    write(fixture, records)
    assert.equal(digest(), saved)
    rmSync(file(config))
    assert.equal(cli('build --brief').requiresEndpoint, true)
    assert.equal(digest(), postTree)
  })
})
