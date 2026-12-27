// Run the installed app from its own directory. Report only public counts,
// never login codes, cookie values, operation references or temporary paths.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { launch } from '../browser.mjs'
import { archiveName } from '../framework/release.mjs'
import { deployment } from './launch.mjs'
import { publicFiles } from './link.mjs'
import { journey } from './journey.mjs'
import { continuous } from './continuous.mjs'
import { race, resetBeforeHeaders } from './conflict.mjs'
import { switchAccount, restart } from './account.mjs'
import { faults } from './faults.mjs'
import { stalled } from './stalled.mjs'
import { logout } from './logout.mjs'
import { panelLifetime, drafts, galleryRecovery } from './panels.mjs'
import { earlyLookup } from './early-lookup.mjs'
import { narrowScreen } from './ui.mjs'

const start = performance.now()
const { values } = parseArgs({
  options: {
    app: { type: 'string' }, together: { type: 'boolean' }, panels: { type: 'boolean' },
  },
})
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

// Compare the public files with the build and check that private files stay local.
async function assets(app) {
  assert(publicFiles.includes('web/prints.webp'))
  assert.equal(new Set(publicFiles).size, publicFiles.length)
  const deployed = deployment(app)
  try {
    const { url } = await deployed.start()
    const get = (path) => fetch(url + path, { redirect: 'error', signal: AbortSignal.timeout(5000) })
    for (const path of ['/club.json', '/ledger.json', '/host.json', '/vendor/' + archiveName]) {
      const response = await get(path)
      assert.equal(response.status, 404, path)
      await response.body.cancel()
    }
    for (const file of publicFiles) {
      const response = await get(file.replace(/^(web|dist)/, ''))
      assert.equal(response.status, 200, file)
      const bytes = Buffer.from(await response.arrayBuffer())
      assert.ok(bytes.equals(readFileSync(join(app, file))), file)
    }
    return publicFiles.length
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
    const panels = [panelLifetime, drafts, galleryRecovery, earlyLookup]
    const tests = [journey, switchAccount, race, resetBeforeHeaders, continuous, faults, stalled, logout, ...panels]
    if (name === 'chromium') tests.push(narrowScreen)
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

const tmp = values.app ? undefined : mkdtempSync(join(tmpdir(), 'kkwari · test '))
try {
  const app = tmp ? join(tmp, 'Print Club') : resolve(values.app)
  const result = { ok: true }
  if (values.panels) result.focus = 'panels'
  if (tmp) {
    const built = run('isolated', '--output', app)
    assert.equal(built.location, realpathSync.native(app))
    const { sourceFiles, check, build, archive, go } = built
    assert.equal(build.requiresEndpoint, false)
    assert.deepEqual(build.hosted, ['gallery', 'market', 'pulse', 'social'])
    result.install = { sourceFiles, check, build, archive, go }
    result.server = backend(app)
    result.guides = run('guide', app)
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
  result.publicFiles = await assets(app)
  assert.equal(hash(binary), binding.wasmSha256)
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
