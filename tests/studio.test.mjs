import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { start } from '../server/main.mjs'
import { startCatalogue, spawnCatalogue } from '../server/catalogue.mjs'
import { quote } from '../examples/agent.mjs'
import { manifest, root } from '../node/cores.mjs'

const sample = {
  copies: 101,
  inks: 2,
  sheets: 61,
  impressions: 122,
  packs: 2,
  vendorId: 'a',
  printKrw: 15760,
  inkKrw: 3300,
  totalKrw: 19060,
}
const second = {
  copies: 201,
  inks: 2,
  sheets: 111,
  impressions: 222,
  packs: 3,
  vendorId: 'b',
  printKrw: 23760,
  inkKrw: 4300,
  totalKrw: 28060,
}
const json = { 'content-type': 'application/json' }
const post = (url, body, headers) =>
  fetch(url, {
    method: 'POST',
    headers: { ...json, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
const boot = async (app, headers = { accept: 'application/json' }) =>
  (await fetch(app.url + '/studio', { headers })).json()
const command = ({ token, view }, action, input = {}) => ({
  token,
  event: { type: 'dispatch', stamp: view.stamp, action, input },
})
const send = async (app, body) => {
  const response = await post(app.url + '/studio/send', body)
  const lines = (await response.text())
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l))
  assert.equal(response.status, 200, JSON.stringify(lines))
  assert.deepEqual(lines.pop(), { done: true })
  return lines
}
async function system(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'kkwari-http-'))
  const file = join(dir, 'quotes.sqlite')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const service = await startCatalogue({ file, ...options })
  t.after(() => service.close())
  const app = await start(0, { studio: service.connection })
  t.after(() => app.close())
  return { app, file, service }
}

test('a headless client reads the actual JSON contract and releases the session, even on a noncanonical form value', async (t) => {
  const { app, service } = await system(t, { scope: 'public' })
  const result = await quote(app.url, '201', '2')
  assert.deepEqual(result.estimate, second)
  assert.deepEqual(result.actions, ['press.estimate'])
  assert.deepEqual(
    result.trace.map((e) => e.phase),
    ['blank', 'pressLoading', 'pressReady', 'pressLoading', 'pressReady'],
  )
  await assert.rejects(
    quote(app.url, '2e3', '2'),
    (e) => e.code === 'INVALID_FORMAT' && e.diagnostic.path === '$.event.input.copies',
  )
  assert.deepEqual(
    service.calls.map((x) => x.action),
    Array(3).fill('press.estimate'),
  )
})

test('a browser JSON viewer can request only the local icon without opening a session', async (t) => {
  const { app, service } = await system(t)
  const response = await fetch(app.url + '/studio', {
    method: 'HEAD',
    headers: { accept: 'application/json' },
  })
  const policy = response.headers
    .get('content-security-policy')
    .split(';')
    .map((s) => s.trim())
  assert.ok(policy.includes("default-src 'none'"))
  assert.ok(policy.includes("form-action 'none'"))
  assert.deepEqual(
    policy.filter((s) => s.startsWith('img-src')),
    ['img-src ' + app.url + '/favicon.ico'],
  )
  assert.equal(
    policy.some((s) => /^(script|connect)-src/.test(s)),
    false,
  )
  const icon = await fetch(app.url + '/favicon.ico')
  assert.equal(icon.status, 200)
  assert.equal(icon.headers.get('content-type'), 'image/svg+xml')
  assert.equal(icon.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(await icon.text(), readFileSync(root + 'web/layers.svg', 'utf8'))
  assert.equal(service.calls.length, 0)
})

test('one /studio URL selects real SSR, narrow JSON, content negotiation and no cache sharing', async (t) => {
  const { app } = await system(t)
  const url = app.url + '/studio'
  for (const [ua, accept, selected] of [
    ['Desktop', 'text/html', 'react'],
    ['Relay-Vue/1', '*/*', 'vue'],
    ['Mobile', 'text/html', 'vue'],
    ['Relay-React/1 Mobile', '*/*', 'react'],
    ['Relay-Agent/1', '*/*', 'json'],
    ['Kkwari-Vue/1', '*/*', 'vue'],
    ['Kkwari-React/1 Mobile', '*/*', 'react'],
    ['Kkwari-Agent/1', '*/*', 'json'],
    ['Kkwari-Agent/1', 'text/html, application/json;q=0', 'react'],
    ['Desktop', 'application/json', 'json'],
    ['Desktop', 'application/json;q=0.4,text/html', 'react'],
    ['Desktop', 'application/json;q=0,*/*', 'react'],
    ['Desktop', 'text/html;q=0,*/*', 'json'],
    ['Desktop', 'image/png', null],
    ['Desktop', '*/*;q=0', null],
  ]) {
    const response = await fetch(url, { headers: { 'user-agent': ua, accept } })
    assert.equal(response.status, selected ? 200 : 406)
    assert.match(response.headers.get('vary'), /User-Agent/i)
    assert.match(response.headers.get('vary'), /Accept/i)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    if (!selected) continue
    assert.equal(response.headers.get('x-relay-renderer'), selected)
    const body = await response.text()
    assert.doesNotMatch(
      body,
      /unitKrw|deliveryKrw|inventory|authorization|requestSchema|\.sqlite|\bsettings\b/i,
    )
    if (selected === 'json') {
      const obj = JSON.parse(body)
      assert.deepEqual(obj.view.estimate, sample)
      assert.deepEqual(obj.view.actions, ['press.estimate', 'press.save'])
      assert.equal(obj.send, '/studio/send')
      assert.deepEqual(
        obj.commands.map((c) => c.action),
        obj.view.actions,
      )
      assert.doesNotMatch(body, /<html/i)
    } else {
      assert.match(body, new RegExp('data-renderer="' + selected + '"'))
      assert.match(body, /19,060원/)
      assert.match(body, selected === 'react' ? /<dl/ : /<table/)
    }
  }
  const head = await fetch(url, { method: 'HEAD', headers: { 'user-agent': 'Relay-Vue/1' } })
  assert.equal(head.headers.get('x-relay-renderer'), 'vue')
  assert.equal(await head.text(), '')
})

test('JSON agent commands drive the same revisioned endpoint, with raw Rust diagnostics and no role or fixture injection', async (t) => {
  const { app, service } = await system(t, { scope: 'public' })
  const state = await boot(app, { 'user-agent': 'Relay-Agent/1' })
  assert.deepEqual(state.view.actions, ['press.estimate'])
  const body = command(state, 'press.estimate', { copies: 201, inks: 2 })
  for (const [bad, status] of [
    [{ ...body, scope: 'review' }, 400],
    [{ ...body, settings: { drop: true } }, 400],
    [JSON.stringify(body).replace('"copies":201', '"copies":201,"copies":42'), 400],
    [JSON.stringify(body).replace('"copies":201', '"copies":201.0000000000000001'), 400],
    [command(state, 'press.estimate', { copies: '201', inks: 2 }), 400],
    [{ ...body, event: { type: 'open' } }, 400],
    [{ ...body, token: 'unknown' }, 403],
    [command(state, 'press.save'), 403],
    [command(state, 'vote.select', { pollId: 'open', candidateId: 'blue' }), 403],
  ])
    assert.equal((await post(app.url + state.send, bad, { 'user-agent': 'Relay-React/1' })).status, status)
  assert.equal(service.calls.length, 1)
  const frames = await send(app, body)
  assert.deepEqual(
    frames.map((f) => f.view.phase),
    ['pressLoading', 'pressReady'],
  )
  assert.deepEqual(frames.at(-1).view.estimate, second)
  assert.equal((await post(app.url + state.send, body)).status, 409)
  assert.equal(service.calls.length, 2)
  assert.equal((await post(app.url + '/studio/close', { token: state.token })).status, 200)
  assert.equal((await post(app.url + state.send, body)).status, 403)
})

test('two HTTP servers, a real socket lost after COMMIT, and a fresh SQLite connection see one saved row', async (t) => {
  let drop = true
  const { app, service, file } = await system(t, {
    afterCommit(res) {
      if (drop) {
        drop = false
        res.destroy()
      }
    },
  })
  const state = await boot(app)
  const body = command(state, 'press.save')
  const frames = await send(app, body)
  assert.deepEqual(
    frames.map((f) => f.view.phase),
    ['pressSaving', 'pressUnknown', 'pressSaved'],
  )
  assert.deepEqual(
    frames.map((f) => f.trace.afterMs),
    [0, 150, null],
  )
  assert.deepEqual(
    service.calls.map((c) => c.action),
    ['press.estimate', 'press.save', 'press.status'],
  )
  assert.equal((await post(app.url + state.send, body)).status, 409)
  const db = new DatabaseSync(file, { readOnly: true })
  const rows = db.prepare('SELECT reference,copies,inks FROM saved').all()
  db.close()
  assert.deepEqual(
    rows.map((r) => ({ ...r })),
    [{ reference: frames.at(-1).view.receiptId, copies: 101, inks: 2 }],
  )
})

test('SQLite service refuses forged prices and stale offers, and survives its process being replaced', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'kkwari-store-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'store.sqlite')
  let child = await spawnCatalogue({ file })
  t.after(() => child.close())
  assert.notEqual(child.pid, process.pid)
  const call = async (action, input) =>
    post(child.connection.url, { action, input }, { authorization: 'Bearer ' + child.connection.key })
  assert.equal((await post(child.connection.url, {})).status, 403)
  const price = async () => (await (await call('press.estimate', { copies: 101, inks: 2 })).json()).data
  const { reference, revision } = await price()
  const request = { copies: 101, inks: 2, reference, revision }
  assert.equal((await call('press.save', { ...request, totalKrw: 1 })).status, 400)
  assert.equal((await (await call('press.save', { ...request, inks: 3 })).json()).code, 'MISMATCHED_INPUT')
  const pair = await Promise.all([call('press.save', request), call('press.save', request)])
  for (const res of pair) assert.equal((await res.json()).data.saved, true)
  const next = await price()
  const db = new DatabaseSync(file)
  db.exec("UPDATE offers SET unitKrw=2500 WHERE vendorId='b'")
  assert.equal(db.prepare('SELECT COUNT(*) n FROM saved').get().n, 1)
  db.close()
  const stale = await call('press.save', { ...request, reference: next.reference })
  assert.equal((await stale.json()).code, 'STALE_RESOURCE')
  await child.close()
  child = await spawnCatalogue({ file })
  const ack = await (await call('press.status', { reference })).json()
  assert.deepEqual(ack.data, { ...request, saved: true })
  const again = await (await call('press.save', request)).json()
  assert.deepEqual(again, ack)
})

test('the actual Worker artifact only contains the checked press contract and its imported rules', async (t) => {
  const { app } = await system(t)
  const binding = JSON.parse(readFileSync(root + 'dist/studio/worker.json'))
  const module = JSON.parse(readFileSync(root + binding.dir + '/contract.json'))
  const actual = await fetch(app.url + '/studio-ui/engine.wasm')
  assert.equal(actual.headers.get('content-type'), 'application/wasm')
  assert.deepEqual(Buffer.from(await actual.arrayBuffer()), readFileSync(root + binding.dir + '/engine.wasm'))
  assert.equal(module.wireId, binding.wireId)
  assert.notEqual(module.wireId, manifest.wireId)
  assert.deepEqual(
    module.commands.map((c) => c.action),
    ['press.estimate', 'press.save', 'press.status'],
  )
  const html = await (await fetch(app.url + '/studio?engine=worker')).text()
  assert.equal(JSON.parse(html.match(/id="bootstrap">([^<]+)<\/script>/)[1]).wireId, module.wireId)
})

test('worker tokens cannot invoke the server engine, change scope, inject a fixture or write as public', async (t) => {
  const { app, service } = await system(t, { scope: 'public' })
  const res = await fetch(app.url + '/studio?engine=worker')
  const html = await res.text()
  const worker = JSON.parse(html.match(/id="bootstrap">([^<]+)<\/script>/)[1])
  assert.equal(worker.runtime, 'worker')
  assert.equal(service.calls.length, 0)
  const remote = await boot(app)
  const request = { action: 'press.estimate', input: { copies: 101, inks: 2 } }
  const call = (body) => post(app.url + '/studio/effect', body)
  assert.equal((await call({ token: remote.token, request })).status, 403)
  assert.equal(
    (await post(app.url + remote.send, { ...command(remote, 'press.save'), token: worker.token })).status,
    403,
  )
  const invalid = [
    { settings: { compete: true } },
    { scope: 'review' },
    { request: { ...request, input: { copies: 10, inks: '2' } } },
  ]
  for (const extra of invalid)
    assert.equal((await call({ token: worker.token, request, ...extra })).status, 400)
  assert.equal(service.calls.length, 1)
  const price = await (await call({ token: worker.token, request })).json()
  const { copies, inks, revision, reference } = price.data
  const attempt = { action: 'press.save', input: { copies, inks, revision, reference } }
  assert.equal((await call({ token: worker.token, request: attempt })).status, 403)
  assert.equal(service.calls.length, 2)
  assert.equal(
    (await call({ token: worker.token, request: { action: 'workshop.read', input: { workshopId: 'ws-7' } } }))
      .status,
    403,
  )
  assert.equal((await post(app.url + '/studio/close', { token: worker.token })).status, 200)
  assert.equal((await call({ token: worker.token, request })).status, 403)
})

test('expired sessions free capacity, and the same command cannot run twice in flight', async (t) => {
  let time = 0,
    block = false
  const waiting = Promise.withResolvers(),
    resume = Promise.withResolvers()
  const service = await startCatalogue({
    beforeRequest: () => {
      if (block) {
        waiting.resolve()
        return resume.promise
      }
    },
  })
  const app = await start(0, { studio: service.connection, lifecycle: { max: 1, ttl: 50, now: () => time } })
  t.after(async () => {
    resume.resolve()
    await app.close()
    await service.close()
  })
  const first = await boot(app)
  const url = app.url + '/studio'
  assert.equal((await fetch(url)).status, 429)
  assert.equal((await fetch(url, { method: 'HEAD' })).status, 200)
  block = true
  const body = command(first, 'press.estimate', { copies: 201, inks: 2 })
  const running = send(app, body)
  await waiting.promise
  time = 90
  assert.equal((await post(url + '/send', body)).status, 429)
  assert.equal((await fetch(url + '?engine=worker')).status, 429)
  resume.resolve()
  assert.deepEqual((await running).at(-1).view.estimate, second)
  assert.equal(service.calls.length, 2)
  time += 50
  const next = await boot(app)
  assert.notEqual(next.token, first.token)
  assert.deepEqual(next.view.estimate, sample)
  assert.equal((await post(url + '/send', body)).status, 403)
  assert.equal((await post(url + '/close', { token: next.token })).status, 200)
  assert.equal((await fetch(url + '?engine=worker')).status, 200)
  time += 60
  assert.deepEqual((await boot(app)).view.estimate, sample)
})

test('a changed backend price invalidates the quote before save, and fresh prices recover the same session', async (t) => {
  const { app, file, service } = await system(t)
  const state = await boot(app)
  const db = new DatabaseSync(file)
  try {
    db.exec("UPDATE offers SET unitKrw=2000 WHERE vendorId='a'")
    const invalid = await send(app, command(state, 'press.save'))
    const last = invalid.at(-1)
    assert.equal(last.view.code, 'STALE_RESOURCE')
    assert.equal(last.view.phase, 'pressUnavailable')
    assert.deepEqual(last.view.actions, ['press.estimate'])
    assert.ok(!last.view.estimate)
    assert.equal(db.prepare('SELECT COUNT(*) n FROM saved').get().n, 0)
    const retry = await send(
      app,
      command({ ...state, view: last.view }, 'press.estimate', { copies: 101, inks: 2 }),
    )
    assert.deepEqual(retry.at(-1).view.estimate, { ...sample, vendorId: 'b' })
    assert.deepEqual(
      service.calls.map((c) => c.action),
      ['press.estimate', 'press.save', 'press.estimate'],
    )
  } finally {
    db.close()
  }
})
