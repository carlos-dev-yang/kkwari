// A real WebView, a background transition, another client and an independent
// database oracle. Programmatic clicks do not measure physical input latency.
import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { site } from '../client/support.mjs'
import { run } from './run.mjs'
import { shipped } from '../../scripts/client/fingerprint.mjs'
import { root } from '../../node/paths.mjs'

const [target, ...other] = process.argv.slice(2)
if (!['ios', 'android'].includes(target) || other.length) throw Error('Expected ios or android')
const { boot } = await import('./' + target + '.mjs')

async function write(origin, method, path, body) {
  const response = await fetch(origin + '/v1/' + path, {
    method, headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  })
  assert.equal(response.status, 200, method + ' ' + path)
  await response.body.cancel()
}

// No test controls in the published Go server. Only the *last* restart,
// after the real checkout, introduces an authentication failure at the API.
async function denial(dir) {
  const backend = join(root, 'backend/folio')
  const original = join(backend, 'client.go')
  const source = readFileSync(original, 'utf8')
  const entry = 'r = site.audit.begin(r, site.actor)'
  assert.equal(source.split(entry).length, 2)
  const path = join(dir, 'expired.go')
  writeFileSync(path, source.replace(entry, entry +
    '\n\tif route == "/v1/session" { fail(w, denied); return }'))
  const overlay = join(dir, 'overlay.json')
  writeFileSync(overlay, JSON.stringify({ Replace: { [original]: path } }))
  const binary = join(dir, 'expired')
  await run('go', ['build', '-buildvcs=false', '-mod=readonly', '-overlay=' + overlay, '-o', binary, '.'],
    { cwd: backend })
  return binary
}

async function exercise({ origins, db, logs, signal, pid, start, stop, dir }, device, expired) {
  let events = []
  async function wait(stage, after = 0) {
    const start = performance.now()
    while (performance.now() - start < 36000) {
      let lines
      try { lines = await device.read() } catch (e) {
        if (e.code !== 'ENOENT') throw e
      }
      if (lines) {
        events = lines.trim().split('\n').map((line) => JSON.parse(line))
        const error = events.find((e) => e.stage === 'failed')
        if (error) throw Error(error.reason + ' after ' + JSON.stringify(events))
        assert.ok(events.filter((e) => e.stage === 'started').length <= 1,
          'WebView restarted during the exercise ' + JSON.stringify(events.map((e) => e.stage)))
        const event = events.slice(after).find((e) => e.stage === stage)
        if (event) return event
      }
      await delay(80)
    }
    throw Error('Missing ' + stage + ' after ' + JSON.stringify(events))
  }

  const screenshots = process.env.KKWARI_SCREENSHOTS
  async function shot(name) {
    if (!screenshots) return
    mkdirSync(screenshots, { recursive: true })
    await device.screenshot(join(screenshots, target + '-' + name + '.png'))
  }

  const { agent, missing } = await wait('started')
  const { modules, viewport } = await wait('detached')
  assert.ok(viewport >= 320 && viewport <= 540, 'mobile viewport ' + viewport)
  assert.deepEqual(modules, ['market', 'pulse', 'social'])
  assert.equal(db().Carts.seoyun.Items.blue, 1)
  assert.equal(db().Carts.seoyun.Version, 2)
  await device.hide()
  await wait('background', events.length)
  await write(origins.seoyun, 'PUT', 'cart', { sku: 'blue', quantity: 2, cartRevision: 2, reference: 'peer' })
  await write(origins.daon, 'POST', 'posts', { body: '다른 화면에서 올린 글', sku: 'blue', reference: 'friend' })
  assert.equal(db().Carts.seoyun.Items.blue, 2)
  assert.equal(db().Orders?.length ?? 0, 0)
  await delay(800)
  await device.show()
  await wait('active', events.length)
  await device.signal('resume')
  const { visibility, total } = await wait('refreshed')
  assert.equal(total, 56000)
  assert.deepEqual(visibility.slice(-2), ['hidden', 'visible'])
  await shot('refreshed')
  const baseline = logs().length
  let local
  try {
    assert.ok(signal('SIGSTOP'))
    assert.match(await run('ps', ['-o', 'state=', '-p', String(pid())]), /^T/)
    await device.signal('offline')
    local = await wait('local')
    assert.deepEqual(local.delta, { command: 2, http: 0, open: 0, ws: 0 })
  } finally {
    signal('SIGCONT')
  }
  await delay(300)
  assert.deepEqual(logs().slice(baseline).filter((e) => e.path.startsWith('/v1/')), [])
  await device.signal('order')
  const { revenue } = await wait('ordered')
  await shot('ordered')
  const writes = logs().length
  const previous = pid()
  await stop()
  await wait('disconnected')
  await start()
  assert.notEqual(pid(), previous)
  const { number, enginePreserved } = await wait('complete')
  assert.equal(enginePreserved, true)
  await shot('history')
  const during = logs().slice(writes).filter((e) => e.path.startsWith('/v1/'))
  assert.ok(during.every((e) => e.kind === 'GET'))
  const reopened = during.filter((e) => /\/(socket|stream)$/.test(e.path)).map((e) => e.path).sort()
  assert.deepEqual(reopened, ['/v1/changes/socket', '/v1/live/stream'])
  const queryReads = during.filter((e) => e.path === '/v1/orders').length
  assert.equal(queryReads, 1)
  const { Orders, Available, Carts } = db()
  assert.equal(Orders.length, 1)
  assert.equal(Orders[0].Account, 'seoyun')
  assert.equal(Orders[0].Number, number)
  assert.equal(Orders[0].Amount, 56000)
  assert.equal(revenue, 56000)
  assert.deepEqual(Orders[0].Items, { blue: 2 })
  assert.equal(Available.blue, 82)
  assert.equal(Object.keys(Carts.seoyun.Items ?? {}).length, 0)
  const orders = logs().filter((e) => e.kind === 'POST' && e.path === '/v1/orders').length
  assert.equal(orders, 1)
  const before = db()
  await device.hide()
  await wait('background', events.length)
  await stop()
  copyFileSync(expired, join(dir, 'folio'))
  const revokedAt = logs().length
  await start()
  await device.show()
  await wait('active', events.length)
  const end = await wait('revoked')
  assert.deepEqual(end.visibility.slice(-4), ['hidden', 'visible', 'hidden', 'visible'])
  const requests = () => logs().slice(revokedAt).filter((e) => e.path.startsWith('/v1/'))
  const auth = requests()
  assert.ok(auth.length > 0 && auth.every((e) => e.kind === 'GET' && e.path === '/v1/session'),
    'only re-authorization before revocation ' + JSON.stringify(auth))
  await delay(1000)
  assert.deepEqual(requests(), auth, 'automatic reopening after revocation')
  const denied = await fetch(origins.seoyun + '/v1/session', { signal: AbortSignal.timeout(3000) })
  assert.equal(denied.status, 401)
  await denied.body.cancel()
  assert.deepEqual(db(), before)
  await shot('revoked')
  assert.equal(events.filter((e) => e.stage === 'started').length, 1)
  return { platform: device.platform, runtime: device.runtime, agent, missing, viewport, modules, visibility, enginePreserved,
    phases: events.map((e) => e.stage), total, local, orders, amount: Orders[0].Amount, revenue,
    stock: Available.blue, queryReads, reopened,
    revocation: { status: denied.status, sessionChecks: auth.length, visibility: end.visibility,
      automaticReopens: 0, privateRows: 0, changedDatabase: false } }
}

const dir = mkdtempSync(join(tmpdir(), 'kkwari-mobile-'))
const cleanup = [() => rmSync(dir, { recursive: true, force: true, maxRetries: 4 })]
const start = performance.now()
let result
let step = 'copy and start Go'
try {
  const server = await site({ restart: true })
  cleanup.push(server.close)
  const product = shipped(server.dir)
  step = 'build the final denial case'
  const expired = await denial(dir)
  step = 'prepare, boot and launch the isolated WebView'
  const device = await boot(server.origins.seoyun + '/room', dir, (fn) => cleanup.push(fn))
  const ready = performance.now()
  step = 'exercise /room with Go'
  result = { product, ...await exercise(server, device, expired), setupMs: Math.round(ready - start),
    exerciseMs: Math.round(performance.now() - ready) }
} catch (cause) {
  throw new Error(`${target} failed during ${step} after ${Math.round(performance.now() - start)} ms`, { cause })
} finally {
  for (const fn of cleanup.reverse()) {
    try { await fn() } catch (error) {
      console.error(error)
      process.exitCode = 1
    }
  }
}
console.log(JSON.stringify({ ok: !process.exitCode, ...result, ms: Math.round(performance.now() - start) }))
