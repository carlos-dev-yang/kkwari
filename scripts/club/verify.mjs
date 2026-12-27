// Run the installed app from its own directory. Report only public counts,
// never login codes, cookie values, operation references or temporary paths.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { launch } from '../browser.mjs'
import { archiveName } from '../framework/release.mjs'
import { deployment } from './launch.mjs'
import { journey } from './journey.mjs'
import { continuous } from './continuous.mjs'
import { race, resetBeforeHeaders } from './conflict.mjs'
import { switchAccount, restart } from './account.mjs'
import { faults } from './faults.mjs'
import { stalled } from './stalled.mjs'
import { logout } from './logout.mjs'
import { panelLifetime, drafts, galleryRecovery } from './panels.mjs'

const start = performance.now()
const { values } = parseArgs({
  options: {
    app: { type: 'string' }, together: { type: 'boolean' }, panels: { type: 'boolean' },
    companion: { type: 'boolean' },
  },
})
assert(!values.companion || (values.app && !values.panels),
  'Use --companion with --app <built photo-free directory> and optionally --together')
assert(!values.panels || (values.app && !values.together), 'Use --panels with --app only')
assert(!values.together || values.app, 'Use --together with --app <built Print Club directory>')
const browsers = (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')
assert(
  browsers.every((b) => ['chromium', 'firefox', 'webkit'].includes(b)) &&
    new Set(browsers).size === browsers.length,
  'KKWARI_BROWSERS must list unique Playwright engines',
)
const root = resolve(import.meta.dirname, '../..')
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')

// Hash the bytes served by a fresh deployment. Bind an optional runtime ZIP
// to this exact set of assets, without including credentials or test data.
async function assets(app) {
  const files = readFileSync(join(import.meta.dirname, 'runtime-files.txt'), 'utf8')
    .trim()
    .split(/\s+/)
  assert.equal(new Set(files).size, files.length)
  const deployed = deployment(app)
  try {
    const { url } = await deployed.start()
    if (values.companion) {
      assert(files.includes('web/prints.webp'))
      assert(!existsSync(join(app, 'web/prints.webp')), 'Expected the photo-free companion')
      files.splice(files.indexOf('web/prints.webp'), 1)
      for (const path of ['/prints.webp', '/club.json', '/host.json', '/vendor/' + archiveName]) {
        const response = await fetch(url + path, { redirect: 'error', signal: AbortSignal.timeout(5000) })
        assert.equal(response.status, 404, path)
        await response.body.cancel()
      }
    }
    const rows = []
    for (const file of files.sort()) {
      const route = file.replace(/^(web|dist)/, '')
      const response = await fetch(url + route, { redirect: 'error', signal: AbortSignal.timeout(5000) })
      assert.equal(response.status, 200, file)
      const digest = hash(new Uint8Array(await response.arrayBuffer()))
      assert.equal(digest, hash(readFileSync(join(app, file))), file)
      rows.push([file, digest])
    }
    return { files: rows.length, sha256: hash(JSON.stringify(rows)) }
  } finally {
    await deployed.close()
  }
}
function run(name, ...args) {
  const output = execFileSync(process.execPath, [join(import.meta.dirname, name + '.mjs'), ...args], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    maxBuffer: 8 * 1024 * 1024,
  })
  const result = JSON.parse(output)
  assert.equal(result.ok, true, name)
  return result
}
function backend(app) {
  const options = {
    cwd: join(app, 'server'),
    env: { ...process.env, GOWORK: 'off', GOFLAGS: '-mod=readonly -buildvcs=false' },
    encoding: 'utf8',
  }
  execFileSync('go', ['mod', 'verify'], options)
  execFileSync('go', ['vet', './...'], options)
  const output = execFileSync('go', ['test', '-race', '-count=1', '-shuffle=on', '-json', './...'], options)
  const events = output
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  const tests = events.filter((e) => e.Action === 'pass' && e.Test && !e.Test.includes('/')).length
  assert(tests > 0)
  assert(!events.some((e) => e.Action === 'fail' || e.Action === 'skip'))
  return { tests, race: true, vet: true }
}

async function exercise(app, name) {
  const browser = await launch(name)
  const result = { version: browser.version() }
  try {
    const panels = [panelLifetime, drafts, galleryRecovery]
    const tests = [journey, switchAccount, race, resetBeforeHeaders, continuous, faults, stalled, logout]
    // The run-only archive consumes a fixed report schema. Focused runs
    // are explicitly marked and cannot qualify an archive for distribution.
    if (!values.app || values.companion) tests.push(...panels)
    for (const test of values.panels ? panels : tests) {
      const deployed = deployment(app)
      const since = performance.now()
      try {
        const service = await deployed.start()
        result[test.name] = await test({ browser, ...service })
        if (test === faults) result.restart = await restart(browser, deployed, service)
        console.error(name, test.name, Math.round(performance.now() - since) + 'ms')
      } catch (error) {
        throw Error(name + ' ' + test.name + ' failed', { cause: error })
      } finally {
        await deployed.close()
      }
    }
    return result
  } finally {
    await browser.close()
  }
}

// One server per rotation, shared by three browser engines. Use the exact
// same UI and ledger assertions as the single-browser journey.
async function together(app) {
  const names = ['chromium', 'webkit', 'firefox']
  const clients = new Map()
  const rounds = []
  try {
    for (const name of names) clients.set(name, await launch(name))
    for (let i = 0; i < names.length; i++) {
      const roles = { mina: names[i], jun: names[(i + 1) % 3], curator: names[(i + 2) % 3] }
      const deployed = deployment(app)
      try {
        const browserFor = (actor) => clients.get(roles[actor])
        const result = await journey({ browserFor, ...(await deployed.start()) })
        rounds.push({ roles, ...result })
      } catch (error) {
        throw Error('Cross-browser journey failed with ' + JSON.stringify(roles), { cause: error })
      } finally {
        await deployed.close()
      }
    }
    return { versions: Object.fromEntries(names.map((name) => [name, clients.get(name).version()])), rounds }
  } finally {
    await Promise.all([...clients.values()].map((client) => client.close()))
  }
}

const tmp = values.app ? undefined : mkdtempSync(join(tmpdir(), 'kkwari · review '))
try {
  const app = tmp ? join(tmp, 'Print Club') : resolve(values.app)
  const result = { ok: true }
  if (values.panels) result.focus = 'panels'
  // A different asset set must never be accepted as a run-only ZIP report.
  if (values.companion) result.focus = 'companion'
  if (tmp) {
    const built = run('isolated', '--output', app)
    assert.equal(built.location, realpathSync.native(app))
    const { sourceFiles, check, build, archive, go } = built
    assert.equal(build.requiresEndpoint, false)
    assert.deepEqual(build.hosted, ['gallery', 'market', 'pulse', 'social'])
    result.install = { sourceFiles, check, build, archive, go }
    result.server = backend(app)
    result.guides = run('guide', app)
    // The install-only suite supplies React and Vue for the adapters. A
    // run-only --app directory never needs node_modules or a bundler.
    result.renderers = run('renderers', app)
    assert.deepEqual(Object.keys(result.renderers.browsers), browsers)
    result.alternate = run('alternate', join(app, 'vendor', archiveName))
    assert.equal(result.alternate.archiveSha256, archive.sha256)
    result.mixed = run('mixed', app)
  }
  const binary = readFileSync(join(app, 'dist/kkwari/engine.wasm'))
  const binding = JSON.parse(
    readFileSync(join(app, 'dist/kkwari/binding.mjs'), 'utf8').replace(/^export default /, ''),
  )
  result.product = {
    assets: await assets(app),
    wasmBytes: binary.length,
    wasmSha256: hash(binary),
    buildId: binding.buildId,
    goSha256: hash(readFileSync(join(app, 'club'))),
  }
  assert.equal(result.product.wasmSha256, binding.wasmSha256)
  assert.match(binding.buildId, /^[a-f0-9]{64}$/)
  if (values.together) result.together = await together(app)
  else {
    result.browsers = {}
    for (const name of browsers) result.browsers[name] = await exercise(app, name)
  }
  result.totalMs = Math.round(performance.now() - start)
  console.log(JSON.stringify(result))
} finally {
  if (tmp) rmSync(tmp, { recursive: true, force: true })
}
