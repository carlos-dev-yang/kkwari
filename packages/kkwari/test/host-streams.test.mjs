// Transport-only checks. Assemble the emitted SDK layout in a disposable directory.
// The fake endpoints and callback expectations are independent of any feature or UI.
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { pathToFileURL } from 'node:url'

const dir = mkdtempSync(join(tmpdir(), 'kkwari-host-streams-'))
after(() => rmSync(dir, { recursive: true, force: true }))
cpSync(new URL('../sdk/', import.meta.url), dir, { recursive: true })
for (const file of ['runtime/host.mjs', 'runtime/operation.mjs'])
  cpSync(new URL('../../../' + file, import.meta.url), join(dir, file))
const { openStreams } = await import(pathToFileURL(join(dir, 'streams.mjs')))
const { KkwariError } = await import(pathToFileURL(join(dir, 'runtime/host.mjs')))

const encoder = new TextEncoder()
const flush = () => new Promise((resolve) => setImmediate(resolve))
const wait = () => Promise.withResolvers()
const dropped = { kind: 'failure', code: 'TRANSPORT' }
const revoked = { kind: 'failure', code: 'FORBIDDEN' }
const fact = (sequence) => ({ kind: 'fact', api: 1, data: { sequence } })
const effect = (action = 'ledger.put') => ({ action, input: { reference: 'q9' }, ticket: 12, afterMs: 0 })
const ready = (revisions) => ({ type: 'ready', revisions })
const change = (module, revision) => ({ type: 'change', module, revision })
const reply = (id, response) => ({ type: 'response', id, response })
const failure = (code) => (e) => e instanceof KkwariError && e.code === code
const ledger = { follow: 'ws', via: 'ws', open: 'ledger.read', refresh: 'ledger.read' }
const funds = { follow: 'ws', open: 'funds.read', refresh: 'funds.read' }
const notes = { follow: 'sse', open: 'notes.read', refresh: 'notes.read' }

function setup(t, modules = { ledger, funds, notes }, overrides = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const life = new AbortController()
  const sockets = [], events = [], decoded = [], endings = [], http = [], auth = []
  const host = { modules, socket: '/data/in_out', events: '/data/news-feed', ...overrides.routes }
  class Socket {
    static OPEN = 1
    readyState = 0
    bufferedAmount = 0
    sent = []
    constructor(url) {
      overrides.opening?.('ws')
      this.url = String(url)
      sockets.push(this)
    }
    open() {
      this.readyState = Socket.OPEN
      this.onopen?.()
    }
    send(raw) {
      if (this.readyState !== Socket.OPEN) throw Error('not open')
      this.sent.push(JSON.parse(raw))
    }
    emit(frame) {
      this.onmessage?.({ data: typeof frame === 'string' ? frame : JSON.stringify(frame) })
    }
    close(code = 1006) {
      if (this.readyState === 3) return
      this.readyState = 3
      this.onclose?.({ code })
    }
  }
  async function fetch(url, options) {
    overrides.opening?.('sse')
    const event = { url: String(url), options }
    events.push(event)
    if (overrides.fetch) return overrides.fetch(url, options)
    const body = new ReadableStream({
      start(controller) {
        event.send = (data) => controller.enqueue(typeof data === 'string' ? encoder.encode(data) : data)
        event.emit = (frame) => event.send('data: ' + JSON.stringify(frame) + '\n\n')
        event.close = () => controller.close()
      },
      cancel() { event.canceled = true },
    })
    return new Response(body, { headers: { 'content-type': 'text/event-stream; charset=utf-8' } })
  }
  const location = new URL(overrides.origin ?? 'https://test.invalid:8443/site')
  for (const [name, value] of Object.entries({ location, WebSocket: Socket, fetch })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value, configurable: true })
    t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name])
  }
  t.after(() => life.abort())
  const streams = openStreams({
    host,
    identity: { id: 'sess_A', actor: 'private', permissions: {} },
    signal: life.signal,
    stop(code) { endings.push(code); life.abort(code) },
    decode(bytes) {
      assert.ok(bytes instanceof Uint8Array)
      const raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      decoded.push(raw)
      // The actual Worker injects Rust. Trip if JS normalized these two inputs first.
      if (raw.includes('"ledger":8,"ledger"') || raw.includes('"notes":8,"notes"') || raw.includes('1.00')) throw new KkwariError('INVALID_INPUT')
      return JSON.parse(raw)
    },
    authorize() { auth.push('check'); return overrides.authorize?.() },
    recoveries: ['ledger.receipt'],
    request(effect, signal) {
      http.push(effect)
      return overrides.request ? overrides.request(effect, signal) : Promise.resolve(fact(7))
    },
  })
  const tick = async (ms) => { t.mock.timers.tick(ms); await flush() }
  function listen(module, log = []) {
    const off = streams.follow(module, (n) => log.push(n), (code) => log.push(code), (on) => log.push(on))
    return { log, off }
  }
  async function start() {
    const opening = streams.start()
    await flush()
    if (sockets.length) {
      sockets[0].open()
      sockets[0].emit(ready(funds === modules.funds ? { ledger: 2, funds: 4 } : { ledger: 2 }))
    }
    events[0]?.emit(ready({ notes: 3 }))
    await opening
  }
  const perform = (action, signal = life.signal) => streams.perform(effect(action), signal, 'ledger')
  return { streams, sockets, events, decoded, endings, http, auth, tick, listen, start, perform, life }
}

test('start opens only configured transports once, binds to the current origin and waits for both initial frames', async (t) => {
  const { streams, sockets, events, listen, decoded } = setup(t)
  const { log } = listen('ledger')
  assert.deepEqual([sockets.length, events.length], [0, 0])
  let started = false
  const opening = streams.start().then(() => { started = true })
  await flush()
  assert.equal(sockets[0].url, 'wss://test.invalid:8443/data/in_out')
  assert.equal(events[0].url, 'https://test.invalid:8443/data/news-feed')
  const { mode, credentials, cache, redirect, headers } = events[0].options
  assert.deepEqual([mode, credentials, cache, redirect], ['same-origin', 'same-origin', 'no-store', 'error'])
  assert.equal(new Headers(headers).get('x-kkwari-session'), 'sess_A')
  assert.equal(new Headers(headers).get('accept'), 'text/event-stream')
  assert.deepEqual(sockets[0].sent, [])
  sockets[0].open()
  assert.deepEqual(sockets[0].sent, [{ type: 'hello', id: 'sess_A' }])
  sockets[0].emit(ready({ funds: 4, ledger: 2 }))
  await flush()
  assert.equal(started, false)
  assert.deepEqual(log, [2, true])
  const raw = '{"type":"ready",\n"revisions":{"notes":3}}'
  // A BOM, a multi-byte comment, a split CRLF, multiple data lines and bare CR.
  for (const b of encoder.encode('\uFEFF: 안녕\r\ndata: {"type":"ready",\rdata:"revisions":{"notes":3}}\r\r'))
    events[0].send(Uint8Array.of(b))
  await opening
  assert.equal(decoded.at(-1), raw)
  assert.deepEqual(listen('notes').log, [3, true])
  await streams.start()
  assert.deepEqual([sockets.length, events.length], [1, 1])
})

test('no follow declarations need no credentials on the wire and no connection', async (t) => {
  const { streams, sockets, events, auth } = setup(t, { manual: { open: 'manual.read' } })
  await streams.start()
  assert.deepEqual([sockets, events, auth], [[], [], []])
})

test('late and reattached readers get the latest per-module watermark without restarting the network', async (t) => {
  const { start, sockets, events, listen, auth } = setup(t)
  await start()
  const first = listen('notes')
  const second = listen('notes')
  first.off()
  first.off()
  events[0].send([2, 3, 6, 4, 6].map((v) => 'data:' + JSON.stringify(change('notes', v)) + '\r\n\r\n').join(''))
  await flush()
  assert.deepEqual(first.log, [3, true])
  assert.deepEqual(second.log, [3, true, 6])
  second.off()
  events[0].emit(change('notes', 9))
  sockets[0].emit(change('funds', 42))
  sockets[0].emit(change('ledger', 8))
  await flush()
  assert.deepEqual(listen('notes').log, [9, true])
  assert.deepEqual(listen('funds').log, [42, true])
  assert.deepEqual(listen('ledger').log, [8, true])
  assert.deepEqual([sockets.length, events.length, auth.length], [1, 1, 0])
})

test('concurrent RPCs use private UUIDs and exact inputs, unrelated/late replies cannot settle another operation', async (t) => {
  const { start, sockets, listen, perform, http } = setup(t, { ledger }, { origin: 'http://127.0.0.1:8700' })
  await start()
  const ws = sockets[0]
  assert.equal(ws.url, 'ws://127.0.0.1:8700/data/in_out')
  const a = perform()
  const b = perform('ledger.read')
  const [, one, two] = ws.sent
  for (const [message, action] of [[one, 'ledger.put'], [two, 'ledger.read']]) {
    assert.match(message.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    assert.deepEqual(message, { type: 'request', id: message.id, action, input: { reference: 'q9' } })
  }
  assert.notEqual(one.id, two.id)
  ws.emit(reply(crypto.randomUUID(), fact(90)))
  ws.emit(reply(two.id, fact(4)))
  ws.emit(reply(two.id, fact(99)))
  ws.emit(change('ledger', 5))
  ws.emit(reply(one.id, fact(3)))
  assert.deepEqual(await Promise.all([a, b]), [fact(3), fact(4)])
  assert.deepEqual(listen('ledger').log, [5, true])
  assert.deepEqual(http, [])
})

test('a broken socket loses the write once; only the Rust-designated receipt can use HTTP', async (t) => {
  const gate = wait()
  const { start, sockets, events, listen, perform, http, tick, auth } = setup(t, undefined, { authorize: () => gate.promise })
  await start()
  const ws = sockets[0], stale = ws.onmessage
  const { log } = listen('ledger')
  const sse = listen('notes')
  const writing = perform()
  ws.close()
  assert.deepEqual(await writing, dropped)
  assert.deepEqual(await perform(), dropped)
  assert.deepEqual(await perform('ledger.status'), dropped)
  assert.deepEqual(await perform('ledger.receipt'), fact(7))
  assert.deepEqual(http, [effect('ledger.receipt')])
  assert.deepEqual(log, [2, true, false])
  assert.deepEqual(sse.log, [3, true])
  await tick(180)
  assert.deepEqual(auth, ['check'])
  assert.equal(sockets.length, 1)
  gate.resolve()
  await flush()
  const replacement = sockets[1]
  replacement.open()
  replacement.emit(ready({ ledger: 7, funds: 4 }))
  const read = perform('ledger.read')
  stale({ data: JSON.stringify(reply(replacement.sent[1].id, fact(1))) })
  stale({ data: JSON.stringify(change('ledger', 500)) })
  replacement.emit(reply(replacement.sent[1].id, fact(7)))
  assert.deepEqual(await read, fact(7))
  assert.deepEqual(log, [2, true, false, 7, true])
  assert.deepEqual([ws.sent.length, replacement.sent.length, events.length], [2, 2, 1])
})

test('out-of-order reconnect cannot re-enable the stale module; unaffected modules can resume', async (t) => {
  const { start, sockets, listen, perform, tick } = setup(t, { ledger, funds })
  await start()
  const watching = listen('ledger')
  sockets[0].emit(change('ledger', 6))
  sockets[0].close()
  const late = listen('ledger')
  await tick(180)
  sockets[1].open()
  sockets[1].emit(ready({ funds: 7, ledger: 4 }))
  assert.deepEqual(listen('funds').log, [7, true])
  assert.deepEqual(await perform(), dropped)
  assert.deepEqual(watching.log, [2, true, 6, false])
  assert.equal(late.log.includes(true), false)
  sockets[1].emit(change('ledger', 6))
  assert.equal(watching.log.at(-1), true)
  assert.equal(late.log.at(-1), true)
  assert.equal(sockets[1].sent.length, 1)
})

test('a request has its own five-second deadline independent of heartbeats; cancellation ignores late replies', async (t) => {
  const { start, sockets, perform, tick, http } = setup(t, { ledger })
  await start()
  const ws = sockets[0]
  const cancel = new AbortController()
  const first = perform('ledger.put', cancel.signal)
  cancel.abort()
  assert.deepEqual(await first, dropped)
  assert.deepEqual(await perform('ledger.put', cancel.signal), dropped)
  const second = perform()
  ws.emit(reply(ws.sent[1].id, fact(777)))
  await tick(4999)
  ws.emit({ type: 'ping' })
  await tick(1)
  assert.deepEqual(await second, dropped)
  await tick(1000)
  assert.deepEqual([ws.sent.length, http.length], [3, 0])
})

test('SSE silence expires at 15 seconds, comments alone are not a heartbeat; WS stays live', async (t) => {
  const { start, sockets, events, listen, tick, auth } = setup(t)
  await start()
  const notes = listen('notes'), ledger = listen('ledger')
  await tick(14000)
  events[0].send(': still here\n\n')
  sockets[0].emit({ type: 'ping' })
  await tick(999)
  assert.deepEqual(notes.log, [3, true])
  await tick(1)
  assert.deepEqual(notes.log, [3, true, false])
  assert.equal(events[0].options.signal.aborted, true)
  await tick(180)
  assert.deepEqual(auth, ['check'])
  events[1].emit(ready({ notes: 10 }))
  await flush()
  assert.deepEqual(notes.log, [3, true, false, 10, true])
  assert.deepEqual(ledger.log, [2, true])
  assert.equal(sockets.length, 1)
})

test('startup waits for simultaneously live handshakes and closes all resources at a finite deadline', async (t) => {
  const { streams, sockets, events, tick, endings } = setup(t)
  const opening = assert.rejects(streams.start(), failure('TIMEOUT'))
  await flush()
  sockets[0].open()
  sockets[0].emit(ready({ ledger: 2, funds: 3 }))
  sockets[0].close()
  events[0].emit(ready({ notes: 3 }))
  await flush()
  await tick(5000)
  await opening
  assert.deepEqual(endings, ['TIMEOUT'])
  assert.equal(events[0].options.signal.aborted, true)
  assert.ok(sockets.every((ws) => ws.readyState === 3))
})

test('abort during stalled authorization retires a dead generation and blocks all late replies and lookups', async (t) => {
  const gate = wait()
  const { start, sockets, events, listen, tick, perform, life, endings, http } = setup(t, undefined, { authorize: () => gate.promise })
  await start()
  const watching = listen('ledger')
  const stale = sockets[0].onmessage
  sockets[0].close()
  await tick(180)
  life.abort('EXPIRED')
  gate.resolve()
  await tick(30000)
  stale({ data: JSON.stringify(change('ledger', 999)) })
  assert.deepEqual(await perform('ledger.receipt'), dropped)
  assert.deepEqual([http.length, sockets.length, events.length, endings.length], [0, 1, 1, 0])
  assert.deepEqual(watching.log, [2, true, false, 'EXPIRED'])
  assert.deepEqual(listen('ledger').log, ['EXPIRED'])
})

test('zero subscribers and invalidated session on reconnect terminate even the unaffected transport', async (t) => {
  const { start, sockets, events, tick, endings, listen } = setup(t, undefined, {
    authorize() { throw new KkwariError('FORBIDDEN') },
  })
  await start()
  events[0].close()
  await flush()
  await tick(180)
  assert.deepEqual(endings, ['FORBIDDEN'])
  assert.equal(sockets[0].readyState, 3)
  assert.deepEqual(listen('ledger').log, ['FORBIDDEN'])
  await tick(60000)
  assert.deepEqual([sockets.length, events.length], [1, 1])
})

for (const code of [401, 403]) {
  test('SSE HTTP ' + code + ' revokes the whole app before either channel can be used', async (t) => {
    const { streams, sockets, endings } = setup(t, undefined, {
      fetch: () => new Response('denied', { status: code }),
    })
    await assert.rejects(streams.start(), failure('FORBIDDEN'))
    assert.deepEqual(endings, ['FORBIDDEN'])
    assert.ok(sockets.every((ws) => ws.readyState === 3))
  })
}

for (const [reason, code, discard] of [
  ['WS close 4403', 'FORBIDDEN', (ws) => ws.close(4403)],
  ['WS denied reply', 'FORBIDDEN', (ws) => ws.emit(reply(ws.sent[1].id, revoked))],
  ['late denied reply', 'FORBIDDEN', (ws) => ws.emit(reply(crypto.randomUUID(), revoked))],
  ['SSE end', 'EXPIRED', (_, event) => event.emit({ type: 'end', code: 'EXPIRED' })],
]) {
  test(reason + ' closes every channel and pending operation exactly once', async (t) => {
    const { start, sockets, events, endings, perform, listen, tick } = setup(t)
    await start()
    const watch = listen('notes')
    const writing = perform()
    discard(sockets[0], events[0])
    await flush()
    assert.deepEqual(endings, [code])
    assert.deepEqual(await writing, dropped)
    assert.deepEqual(watch.log, [3, true, code])
    assert.equal(sockets[0].readyState, 3)
    assert.equal(events[0].options.signal.aborted, true)
    await tick(20000)
    assert.deepEqual([sockets.length, events.length], [1, 1])
  })
}

for (const [reason, frame] of [
  ['missing ready', change('ledger', 2)],
  ['premature ping', { type: 'ping' }],
  ['extra module', ready({ ledger: 1, other: 2 })],
  ['missing module', ready({})],
  ['zero', ready({ ledger: 0 })],
  ['overflow', ready({ ledger: 4294967296 })],
  ['string revision', ready({ ledger: '3' })],
  ['boolean revision', ready({ ledger: true })],
  ['extra property', { ...ready({ ledger: 1 }), actor: 'hidden' }],
  ['duplicate key', '{"type":"ready","revisions":{"ledger":8,"ledger":1}}'],
  ['decimal spelling', '{"type":"ready","revisions":{"ledger":1.00}}'],
  ['invalid termination', { type: 'end', code: 'RETRY' }],
]) {
  test('WS rejects ' + reason + ' before delivery', async (t) => {
    const { streams, sockets, decoded, endings, listen } = setup(t, { ledger })
    const watching = listen('ledger')
    const opening = assert.rejects(streams.start(), failure('INVALID_RESPONSE'))
    await flush()
    sockets[0].open()
    sockets[0].emit(frame)
    await opening
    assert.deepEqual(watching.log, ['INVALID_RESPONSE'])
    assert.deepEqual(endings, ['INVALID_RESPONSE'])
    if (typeof frame === 'string') assert.deepEqual(decoded, [frame])
  })
}

for (const [reason, frame] of [
  ['second ready', ready({ ledger: 3 })],
  ['unknown module', change('funds', 3)],
  ['unknown key', { ...change('ledger', 3), grant: true }],
  ['wrong response id', reply(1, fact(7))],
  ['non-object', null],
  ['unknown type', { type: 'hello' }],
  ['binary', new Uint8Array([0])],
  ['oversized UTF-8', '봄'.repeat(50000)],
]) {
  test('WS rejects ' + reason + ' after ready', async (t) => {
    const { start, sockets, listen, endings } = setup(t, { ledger })
    await start()
    const watching = listen('ledger')
    sockets[0].onmessage({ data: typeof frame === 'object' && !(frame instanceof Uint8Array) ? JSON.stringify(frame) : frame })
    assert.deepEqual(watching.log, [2, true, 'INVALID_RESPONSE'])
    assert.deepEqual(endings, ['INVALID_RESPONSE'])
  })
}

for (const [reason, fragments] of [
  ['bad UTF-8', ['data: {"type":"', Uint8Array.of(0xc3), '"}\n\n']],
  ['oversized line with no delimiter', ['data: ', 'x'.repeat(140000)]],
  ['oversized event spread over lines', ['data: {}\n'.repeat(20000)]],
  ['wrong transport', ['data: ' + JSON.stringify(reply(crypto.randomUUID(), fact(3))) + '\n\n']],
  ['duplicate raw keys', ['data: {"type":"ready","revisions":{"notes":8,"notes":1}}\n\n']],
]) {
  test('SSE rejects ' + reason + ' and cancels the reader', async (t) => {
    const { streams, events, endings } = setup(t, { notes })
    const opening = assert.rejects(streams.start(), failure('INVALID_RESPONSE'))
    await flush()
    for (const fragment of fragments) events[0].send(fragment)
    await opening
    assert.deepEqual(endings, ['INVALID_RESPONSE'])
    assert.equal(events[0].canceled, true)
  })
}

test('SSE refuses an HTML login page returned as HTTP 200', async (t) => {
  const { streams, endings } = setup(t, { notes }, {
    fetch: () => new Response('<h1>Sign in</h1>', { headers: { 'content-type': 'text/html' } }),
  })
  await assert.rejects(streams.start(), failure('INVALID_RESPONSE'))
  assert.deepEqual(endings, ['INVALID_RESPONSE'])
})

for (const [key, route] of [
  ['socket', '//outside.invalid/ws'],
  ['socket', 'https://test.invalid:8443/ws'],
  ['socket', '/api/../socket'],
  ['socket', '/api/ws\n'],
  ['events', '/api?token'],
  ['events', '/\\outside.invalid'],
  ['events', '/api/%2E%2E/events'],
  ['events', '/' + 'n'.repeat(256)],
]) {
  test('preflight rejects ' + JSON.stringify(route.slice(0, 40)) + ' before any network access', (t) => {
    const attempts = []
    assert.throws(() => setup(t, undefined, {
      routes: { [key]: route },
      opening: (kind) => attempts.push(kind),
    }), failure('INVALID_INPUT'))
    assert.deepEqual(attempts, [])
  })
}

test('module owner comes from the bound engine, never from an action prefix or a follow-only declaration', async (t) => {
  const { streams, start, sockets, life, perform, http } = setup(t)
  await start()
  for (const name of ['funds', 'notes', 'missing'])
    assert.deepEqual(await streams.perform(effect(), life.signal, name), dropped)
  const reading = perform('accounts.inspect')
  assert.equal(sockets[0].sent[1].action, 'accounts.inspect')
  sockets[0].emit(reply(sockets[0].sent[1].id, fact(14)))
  assert.deepEqual(await reading, fact(14))
  assert.deepEqual(http, [])
})

test('a WS heartbeat advances only its own idle deadline; a failed authority lookup retries without dialing', async (t) => {
  let failures = 1
  const { start, sockets, events, listen, auth, tick } = setup(t, undefined, {
    authorize() { if (failures-- > 0) throw new KkwariError('TRANSPORT') },
  })
  await start()
  const ledger = listen('ledger')
  await tick(14000)
  events[0].emit({ type: 'ping' })
  await flush()
  await tick(1000)
  assert.deepEqual(ledger.log, [2, true, false])
  assert.equal(sockets[0].readyState, 3)
  await tick(180)
  await tick(359)
  assert.deepEqual([sockets.length, auth.length], [1, 1])
  await tick(1)
  assert.deepEqual([sockets.length, auth.length], [2, 2])
  sockets[1].open()
  sockets[1].emit(ready({ funds: 4, ledger: 2 }))
  assert.deepEqual(ledger.log, [2, true, false, 2, true])
  assert.equal(events.length, 1)
})

test('SSE drops unterminated bytes at EOF; a new response never joins the previous partial event', async (t) => {
  const { start, events, listen, tick } = setup(t, { notes })
  await start()
  const watcher = listen('notes')
  events[0].send('data: {"type":"change","module":"notes","revision":35}\n')
  events[0].close()
  await flush()
  await tick(180)
  events[1].emit(ready({ notes: 4 }))
  await flush()
  assert.deepEqual(watcher.log, [3, true, false, 4, true])
})

for (const [kind, request] of [
  ['HTTP denial', () => { throw new KkwariError('FORBIDDEN') }],
  ['raw denial', () => encoder.encode(JSON.stringify(revoked))],
  ['decoded denial', () => revoked],
]) {
  test(kind + ' from a recovery read ends the whole application', async (t) => {
    const { start, sockets, events, endings, perform } = setup(t, undefined, { request })
    await start()
    sockets[0].close()
    assert.deepEqual(await perform('ledger.receipt'), dropped)
    assert.deepEqual(endings, ['FORBIDDEN'])
    assert.equal(events[0].options.signal.aborted, true)
  })
}

test('a cancelled fallback settles even if the HTTP adapter has not delivered its late reply', async (t) => {
  const gate = wait()
  let joined
  const { start, sockets, perform, endings } = setup(t, { ledger }, {
    request(_, signal) { joined = signal; return gate.promise },
  })
  await start()
  sockets[0].close()
  const cancel = new AbortController()
  const result = perform('ledger.receipt', cancel.signal)
  cancel.abort()
  assert.equal(joined.aborted, true)
  assert.deepEqual(await Promise.race([result, flush().then(() => 'stuck')]), dropped)
  gate.resolve(fact(42))
  await flush()
  assert.deepEqual(endings, [])
})

test('a hint callback that closes the socket cannot publish a spurious online event for that dead link', async (t) => {
  const { streams, sockets, tick, life } = setup(t, { ledger, funds })
  const ledgerLog = [], fundsLog = []
  streams.follow('ledger', (n) => { ledgerLog.push(n); sockets[0].close() }, () => {}, (v) => ledgerLog.push(v))
  streams.follow('funds', (n) => fundsLog.push(n), () => {}, (v) => fundsLog.push(v))
  const opening = streams.start().catch((e) => e.code)
  sockets[0].open()
  sockets[0].emit(ready({ ledger: 2, funds: 3 }))
  await tick(10)
  assert.deepEqual(ledgerLog, [2, false])
  assert.deepEqual(fundsLog, [])
  life.abort()
  assert.equal(await opening, 'CLOSED')
})

test('a throwing socket send retires the connection and cannot strand a Rust receipt read', async (t) => {
  const { start, sockets, perform, listen, http } = setup(t, { ledger })
  await start()
  const watch = listen('ledger')
  sockets[0].send = () => { throw new Error('closed while writing') }
  assert.deepEqual(await perform(), dropped)
  assert.deepEqual(watch.log, [2, true, false])
  assert.deepEqual(await perform('ledger.receipt'), fact(7))
  assert.deepEqual(http, [effect('ledger.receipt')])
})

test('disconnection is visible to all modules before delivery of the first offline callback', async (t) => {
  const { start, sockets, streams, listen } = setup(t, { ledger, funds })
  await start()
  let during
  streams.follow('ledger', () => {}, () => {}, (on) => { if (!on) during = listen('funds') })
  sockets[0].close()
  assert.deepEqual(during.log, [false, 4])
})

test('an unresponsive HTTP recovery adapter also gets a finite deadline', async (t) => {
  const gate = wait()
  let joined
  const { start, sockets, perform, tick } = setup(t, { ledger }, {
    request(_, signal) { joined = signal; return gate.promise },
  })
  await start()
  sockets[0].close()
  const result = perform('ledger.receipt')
  await tick(5000)
  assert.equal(joined.aborted, true)
  assert.deepEqual(await Promise.race([result, flush().then(() => 'stuck')]), dropped)
  gate.resolve(fact(42))
})

test('malformed HTTP receipt bytes remain an invalid response and cannot be reported as a lost write', async (t) => {
  const { start, sockets, perform, endings } = setup(t, { ledger }, {
    request: () => encoder.encode('{"kind":"fact","api":1.00,"data":{}}'),
  })
  await start()
  sockets[0].close()
  assert.deepEqual(await perform('ledger.receipt'), { kind: 'failure', code: 'INVALID_RESPONSE' })
  assert.deepEqual(endings, [])
})
