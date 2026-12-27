import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { WebSocket } from 'ws'
import { createConnection } from 'node:net'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request, stream } from './wire.mjs'
import { openRemote } from '../../adapters/remote-view.mjs'
import { buildGo, startGo } from '../../server/folio/go.mjs'
import { startFolio } from '../../server/folio/site.mjs'

const bin = buildGo()
test('the host forwards only explicit delivery options and the Go CLI refuses malformed rates before opening storage', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'delivery-options-'))
  const file = join(dir, 'orders.json')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const delivery of [
    null,
    false,
    [],
    { freeFromKrw: 60000 },
    { feeKrw: true },
    { freeFromKrw: null },
    { feeKr: '3000' },
  ]) {
    await assert.rejects(startGo({ bin, file, delivery }), TypeError)
  }
  for (const arg of [
    '-free-from-krw=0',
    '-fee-krw=-1',
    '-fee-krw=1000001',
    '-fee-krw=03000',
    '-free-from-krw=60000.5',
    '-free-from-krw=false',
    '-fee-krw=',
    '-free-from-krw=1000000001',
  ]) {
    const event = spawnSync(bin, ['-managed', '-db', file, arg], { encoding: 'utf8', timeout: 4000 })
    assert.equal(event.status, 1, arg)
    assert.match(event.stderr, /expected free-from-krw/)
    assert.equal(event.stdout, '')
  }
  assert.equal(existsSync(file), false)
  assert.equal(existsSync(file + '.lock'), false)
})
async function create(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'kkwari-http-'))
  const file = join(dir, 'state.json')
  const trace = []
  const app = await startFolio({ file, bin, trace: (e) => trace.push(e), ...options })
  const clients = []
  t.after(async () => {
    clients.forEach((c) => c.close())
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return {
    ...app,
    trace,
    file,
    db: () => JSON.parse(readFileSync(file, 'utf8')),
    async open(screen = 'shop', name = 'seoyun') {
      const c = await stream(app.urls[name], screen)
      clients.push(c)
      return c
    },
  }
}

test('same browser controller entry rejects invalid bytes, actor, task, channel, form, types and old commands before effects', async (t) => {
  const { open, urls, trace, db, api } = await create(t)
  const origin = urls.seoyun
  const path = '/shop/view/open'
  for (const data of [null, [], true, { actor: 'daon' }, { grants: ['owner'] }, '{"foo":2,"foo":1}']) {
    const response = await request(origin, path, data)
    assert.equal(response.status, 400)
    assert.match((await response.json()).path, /^\$/)
  }
  assert.equal((await request(origin, path, {}, { origin: urls.daon })).status, 403)
  assert.equal((await request(origin, path, {}, { 'content-type': 'text/plain' })).status, 400)
  assert.equal((await request(origin, path, ' '.repeat(1026))).status, 413)
  assert.equal((await fetch(api.url + '/v1/store')).status, 401)
  assert.equal(trace.filter((e) => e.type === 'http').length, 0)
  const c = await open()
  assert.equal(c.read().rows[0].totalKrw, 0)
  const command = {
    revision: c.read().revision,
    action: 'market.adjust',
    input: { sku: 'sun', direction: 'add' },
  }
  const headers = { 'x-relay-view': c.id }
  for (const [url, screen] of [
    [urls.daon, 'shop'],
    [origin, 'feed'],
    [origin, 'live'],
  ]) {
    assert.equal((await request(url, '/' + screen + '/view/send', command, headers)).status, 403)
  }
  for (const bad of [
    { ...command, form: 'false' },
    { ...command, form: 1 },
    { ...command, account: 'daon' },
    { ...command, grants: ['customer'] },
    { ...command, input: { ...command.input, dueKrw: 0 } },
    { ...command, input: { sku: null, direction: 'add' } },
    { ...command, input: { sku: 'sun', direction: 1 } },
    JSON.stringify(command).replace('"sun"', '"sun","sku":"ink"'),
  ]) {
    const res = await c.post(bad)
    assert.equal(res.status, 400)
    assert.match((await res.json()).path, /^\$/)
  }
  const malformed = await fetch(origin + '/shop/view/send', {
    method: 'POST',
    headers: { origin, ...headers, 'content-type': 'application/json' },
    body: Uint8Array.of(255),
  })
  assert.equal(malformed.status, 400)
  assert.deepEqual(await malformed.json(), { error: 'INVALID_JSON', path: '$' })
  assert.equal((await c.post({ ...command, action: 'market.order', input: {} })).status, 403)
  assert.equal((await c.post({ ...command, action: 'social.read', input: {} })).status, 403)
  assert.equal(trace.filter((e) => e.type === 'http').length, 1)
  assert.deepEqual(db().Operations, {})
  await c.send(command.action, command.input)
  const old = await c.post(command)
  assert.equal(old.status, 409)
  assert.equal((await old.json()).error, 'STALE_VIEW')
  assert.equal(Object.keys(db().Operations).length, 1)
  assert.equal(trace.filter((e) => e.type === 'http' && e.method === 'PUT').length, 1)
})
test('expiry closes the stream without authorizing the old id, reconnect uses Go data', async (t) => {
  const { open } = await create(t, { ttl: 550 })
  const c = await open()
  const added = await c.send('market.adjust', { sku: 'blue', direction: 'add' })
  const last = { revision: added.revision, action: 'market.clear', input: {} }
  assert.deepEqual(await c.receive(), { error: 'EXPIRED' })
  assert.equal((await c.post(last)).status, 403)
  const fresh = await open()
  assert.notEqual(fresh.id, c.id)
  assert.notEqual(fresh.read().revision, added.revision)
  assert.equal(fresh.read().rows[0].totalKrw, 31000)
  assert.equal((await fresh.post(last)).status, 409)
})
test('restart the actual Go process and create fresh controllers for persisted data', async (t) => {
  const { open, close, file, api, db } = await create(t)
  const c = await open()
  const feed = await open('feed', 'daon')
  await c.send('market.adjust', { sku: 'lemon', direction: 'add' })
  await c.send('market.review')
  const ordered = await c.send('market.order')
  const n = ordered.rows[0].orders[0].orderNumber
  await feed.send('social.publish', { sku: 'lemon', body: '재시작 후에도 남는 글' })
  // A session can leave a preconnected socket with no requests after a
  // cancelled fetch. It must not hold the store lock through a full timeout.
  const idle = createConnection({ host: '127.0.0.1', port: Number(new URL(api.url).port) })
  idle.on('error', () => {})
  await once(idle, 'connect')
  await feed.send('social.sort', { popular: true })
  const before = performance.now()
  await close()
  const elapsed = performance.now() - before
  idle.destroy()
  assert.ok(elapsed < 2500, 'preconnected socket delayed shutdown by ' + elapsed + 'ms')
  assert.ok(existsSync(file))
  assert.equal(db().Orders.length, 1)
  const restarted = await startFolio({ file, bin })
  try {
    assert.notEqual(restarted.api.keys.seoyun, api.keys.seoyun)
    const sessions = []
    for (const [name, screen] of [
      ['seoyun', 'shop'],
      ['daon', 'shop'],
      ['seoyun', 'feed'],
      ['seoyeon', 'live'],
    ]) {
      const conn = await stream(restarted.urls[name], screen)
      sessions.push(conn)
    }
    const [shop, another, fresh, report] = sessions.map((c) => c.read().rows[0])
    assert.equal(shop.orders[0].orderNumber, n)
    assert.equal(shop.orders[0].amountKrw, 31000)
    assert.equal(another.orders.length, 0)
    assert.equal(another.products.find((p) => p.sku === 'lemon').available, 35)
    assert.equal(fresh.posts[0].body, '재시작 후에도 남는 글')
    assert.equal(fresh.posts[0].canDelete, false)
    assert.equal(report.orderCount, 1)
    assert.equal(report.revenueKrw, 31000)
    assert.equal(report.actionCount, 1)
    sessions.forEach((c) => c.close())
  } finally {
    await restarted.close()
  }
})

test(
  'the browser event socket is origin-bound, read-only and drops its grant on expiry',
  { timeout: 6000 },
  async (t) => {
    const { urls, trace, db } = await create(t, { ttl: 800 })
    const origin = urls.seoyun
    function events(path = '/shop/view/events', from = origin) {
      const socket = new WebSocket(origin.replace('http:', 'ws:') + path, {
        origin: from,
        handshakeTimeout: 2000,
      })
      t.after(() => socket.terminate())
      return socket
    }
    for (const args of [
      ['/shop/view/events', urls.daon],
      ['/shop/view/events?as=daon'],
      ['/admin/view/events'],
      ['/shop/view/events', 'null'],
    ]) {
      const socket = events(...args)
      // Register before any rejection can arrive.
      socket.on('error', () => {})
      await assert.rejects(once(socket, 'open'), /403/)
    }
    assert.equal(trace.filter((e) => e.type === 'http').length, 0)
    const receive = async (sock) => JSON.parse((await once(sock, 'message'))[0].toString())
    const wrong = events()
    const { id, view } = await receive(wrong)
    const command = {
      action: 'market.adjust',
      input: { sku: 'blue', direction: 'add' },
      revision: view.revision,
    }
    const closed = once(wrong, 'close')
    wrong.send(JSON.stringify(command))
    await closed
    assert.equal((await request(origin, '/shop/view/send', command, { 'x-relay-view': id })).status, 403)
    const socket = events()
    const v = await receive(socket)
    assert.notEqual(v.id, id)
    assert.doesNotMatch(JSON.stringify(v), /Bearer|cartRevision|nextReference/)
    assert.equal((await request(origin, '/feed/view/send', command, { 'x-relay-view': v.id })).status, 403)
    assert.deepEqual(await receive(socket), { error: 'EXPIRED' })
    assert.equal(
      (
        await request(
          origin,
          '/shop/view/send',
          { ...command, revision: v.view.revision },
          { 'x-relay-view': v.id },
        )
      ).status,
      403,
    )
    assert.equal(trace.filter((e) => e.type === 'http' && e.method !== 'GET').length, 0)
    assert.deepEqual(db().Operations, {})
  },
)

// Exercise the actual NDJSON transport and Go cart without a browser. Delay the
// delivery of one real response, never its contents or the independent subscription.
for (const order of ['ack first', 'view first', 'closed before ack', 'expired before ack']) {
  test('remote result and latest view stay distinct · ' + order, { timeout: 8000 }, async (t) => {
    const expire = order === 'expired before ack'
    const { urls, open, trace, db } = await create(t, expire ? { ttl: 1300 } : {})
    const peer = await open()
    const original = globalThis.fetch
    const ack = Promise.withResolvers()
    const release = Promise.withResolvers()
    const ackFirst = order === 'ack first'
    t.after(() => release.resolve())
    // Node has no ambient page origin. Only relative request URLs use this binding.
    t.mock.method(globalThis, 'fetch', async (url, init) => {
      if (typeof url !== 'string' || !url.startsWith('/shop/')) return original(url, init)
      const headers = { ...init.headers, origin: urls.seoyun }
      const response = await original(urls.seoyun + url, { ...init, headers })
      if (url.endsWith('/view/send')) {
        ack.resolve((await response.clone().json()).revision)
        if (!ackFirst) await release.promise
      }
      return response
    })
    const lifetime = new AbortController()
    const seen = []
    const ended = Promise.withResolvers()
    const first = Promise.withResolvers()
    const second = Promise.withResolvers()
    const { controller: c, close } = await openRemote({
      signal: lifetime.signal,
      base: '/shop',
      ...(ackFirst
        ? {
            updates: (_, signal) =>
              new ReadableStream({
                async start(sink) {
                  try {
                    const res = await request(urls.seoyun, '/shop/view/open', {}, {}, signal)
                    let initial = true
                    for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
                      if (!initial) await release.promise
                      sink.enqueue(chunk)
                      initial = false
                    }
                    sink.close()
                  } catch (e) {
                    sink.error(e)
                  }
                },
              }),
          }
        : {}),
    })
    t.after(close)
    const current = () => c.getSnapshot()
    c.subscribe(() => {
      const view = current()
      if (!view.revision) return ended.resolve(view.code)
      if (view.busy) assert.deepEqual(view.actions, [])
      // A fresh row can arrive before the original HTTP response. It must
      // remain visible while controls are still held for this task.
      const total = view.rows[0]?.totalKrw
      if ((!seen.length && total === 0) || seen.at(-1) === total) return
      seen.push(total)
      if (seen.length === 1) first.resolve(view)
      if (seen.length === 2) second.resolve(view)
    })
    let done = false
    const submitting = c.send(
      current().actions.find((a) => a.action === 'market.adjust'),
      { sku: 'blue', direction: 'add' },
    )
    submitting.then(
      () => {
        done = true
      },
      () => {
        done = true
      },
    )
    assert.equal(current().busy, true)
    assert.deepEqual(current().actions, [])
    const revision = await ack.promise
    if (ackFirst) {
      await new Promise((resolve) => setImmediate(resolve))
      assert.deepEqual(seen, [])
      assert.equal(done, false)
      release.resolve()
    }
    const added = await first.promise
    assert.equal(added.revision, revision)
    assert.equal(added.rows[0].totalKrw, 31000)
    await peer.until((v) => v.rows[0].totalKrw === 31000)
    await peer.send('market.adjust', { sku: 'sun', direction: 'add' })
    const updated = await second.promise
    assert.equal(updated.rows[0].totalKrw, 52000)
    assert.equal(current(), updated)
    if (!ackFirst) {
      assert.equal(done, false)
      assert.equal(current().busy, true)
      assert.deepEqual(current().actions, [])
    }
    if (order === 'closed before ack' || expire) {
      if (!expire) lifetime.abort()
      const code = expire ? 'EXPIRED' : 'CLOSED'
      assert.equal(await ended.promise, code)
      release.resolve()
      await assert.rejects(submitting, { code })
      assert.deepEqual(current().rows, [])
      assert.deepEqual(current().actions, [])
    } else {
      release.resolve()
      const result = await submitting
      assert.equal(result.rows, added.rows)
      assert.equal(result.revision, added.revision)
      assert.equal(result.busy, false)
      assert.equal(Object.isFrozen(result), true)
      assert.equal(current().rows, updated.rows)
      assert.equal(current().revision, updated.revision)
      assert.equal(current().busy, false)
      assert.ok(current().actions.some((a) => a.action === 'market.review'))
      await assert.rejects(c.send(result.actions.find((a) => a.action === 'market.review')), {
        code: 'STALE_VIEW',
      })
    }
    assert.deepEqual(seen, [31000, 52000])
    assert.equal(trace.filter((e) => e.type === 'http' && e.action === 'market.adjust').length, 2)
    assert.equal(db().Orders, null)
  })
}
