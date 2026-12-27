// Use the installed file layout. No business feature, web server or renderer
// is needed to test the document boundary and incomplete Worker startup.
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { pathToFileURL } from 'node:url'

const dir = mkdtempSync(join(tmpdir(), 'kkwari-sdk-'))
after(() => rmSync(dir, { recursive: true, force: true }))
cpSync(new URL('../sdk/', import.meta.url), dir, { recursive: true })
for (const file of ['runtime/app', 'runtime/controller', 'runtime/host', 'runtime/operation', 'runtime/stream',
  'adapters/realtime', 'adapters/stream-codec', 'adapters/recovery'])
  cpSync(new URL('../../../' + file + '.mjs', import.meta.url), join(dir, file + '.mjs'))
writeFileSync(join(dir, 'binding.mjs'), "export default { modules: ['meter', 'stock'], external: true }\n")
const entry = pathToFileURL(join(dir, 'index.mjs')).href
const { startKkwari: start, KkwariError } = await import(entry)
const { startKkwari: copy } = await import(entry + '?other')
const config = { endpoint: '/api/effect' }
const failure = (code) => (e) => e instanceof KkwariError && e.code === code

function page(t, Worker) {
  const view = new EventTarget()
  for (const [key, value] of Object.entries({
    document: { defaultView: view }, location: new URL('https://app.example/store'), Worker,
  })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { value, configurable: true })
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key])
  }
  return view
}

test('invalid routes and authority options never acquire a document or run an accessor', async (t) => {
  let attempts = 0, reads = 0
  page(t, class { constructor() { attempts++; throw Error() } })
  for (const endpoint of [undefined, null, '', 'relative', '//outside.example', '/\\outside.example',
    'https://app.example/effect', 'http://outside.example', '/\t/other', '/api?token=x', '/api#token', {}, 1]) {
    await assert.rejects(start({ endpoint }), failure('INVALID_INPUT'))
  }
  for (const options of [null, [], { ...config, lang: 'es' }, { ...config, grants: [] },
    { ...config, scope: 'review' }, { ...config, token: 'client' }, { ...config, actor: 'other' },
    { ...config, [Symbol()]: 0 }, { get endpoint() { reads++; return '/api' } }])
    await assert.rejects(start(options), failure('INVALID_INPUT'))
  assert.deepEqual([attempts, reads], [0, 0])
  await assert.rejects(start(config), failure('WORKER_FAILED'))
  assert.equal(attempts, 1)
})

test('a pre-existing document marker is never read as a session or config', async (t) => {
  let reads = 0, attempts = 0
  page(t, class { constructor() { attempts++ } })
  Object.defineProperty(document, Symbol.for('kkwari.document.owner'), {
    get() { reads++; return { endpoint: '//outside.example', grants: ['staff'] } },
  })
  await assert.rejects(start(config), failure('DUPLICATE_OWNER'))
  assert.deepEqual([reads, attempts], [0, 0])
})

test('missing browser support is distinct from Worker startup failure', async (t) => {
  await assert.rejects(start(config), failure('UNSUPPORTED_DOCUMENT'))
  page(t, undefined)
  await assert.rejects(start(config), failure('UNSUPPORTED_DOCUMENT'))
})

test('reentry and another URL cannot create a second Worker during startup or after failure', async (t) => {
  let nested, attempts = 0, terminated = 0
  page(t, class {
    constructor() {
      if (++attempts === 1) nested = copy(config).catch((e) => e.code)
    }
    postMessage() { queueMicrotask(() => this.onerror?.({ preventDefault() {} })) }
    terminate() { terminated++ }
  })
  const first = start(config)
  await assert.rejects(copy(config), failure('DUPLICATE_OWNER'))
  await assert.rejects(first, failure('WORKER_FAILED'))
  assert.equal(await nested, 'DUPLICATE_OWNER')
  await assert.rejects(start(config), failure('DUPLICATE_OWNER'))
  assert.deepEqual([attempts, terminated], [1, 1])
})

test('synchronous boot post failure closes every opening link and terminates once', async (t) => {
  let terminated = 0
  page(t, class {
    postMessage() { throw new Error('unavailable') }
    terminate() { terminated++ }
  })
  await assert.rejects(start(config), failure('WORKER_FAILED'))
  await assert.rejects(copy(config), failure('DUPLICATE_OWNER'))
  assert.equal(terminated, 1)
})

test('leaving an opening document releases its Worker without waiting for a reply', async (t) => {
  let terminated = 0
  const view = page(t, class {
    postMessage() {}
    terminate() { terminated++ }
  })
  const opening = start(config)
  view.dispatchEvent(new Event('pagehide'))
  await assert.rejects(opening, failure('CLOSED'))
  assert.equal(terminated, 1)
})

test('a cached document keeps its opening Worker until a real departure', async (t) => {
  let terminated = 0
  const view = page(t, class {
    postMessage() {}
    terminate() { terminated++ }
  })
  const opening = start(config).catch((e) => e.code)
  for (let i = 0; i < 2; i++) {
    view.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }))
    view.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
    assert.equal(terminated, 0)
    await assert.rejects(copy(config), failure('DUPLICATE_OWNER'))
  }
  view.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: false }))
  assert.equal(terminated, 1)
  assert.equal(await opening, 'CLOSED')
})

for (const [phase, deadline] of [['startup', 15000], ['idle', 24000], ['command', 15000]]) {
  test(phase + ' counts active time across a long cache stay', async (t) => {
    let now = 0, terminated = 0
    t.mock.timers.enable({ apis: ['setTimeout'] })
    t.mock.method(performance, 'now', () => now)
    function tick(ms) {
      now += ms
      t.mock.timers.tick(ms)
    }
    const view = page(t, class {
      postMessage({ options }) {
        if (!options || phase === 'startup') return
        for (const module of ['meter', 'stock']) {
          const packet = JSON.stringify({
            protocol: 'kkwari.stream/1', id: module, seq: 1, kind: 'view',
            view: {
              protocol: 'kkwari.view/1', revision: '1', busy: false, lang: 'en', rows: [], columns: [],
              actions: [{ action: module + '.read', access: 'read' }],
            },
          })
          this.onmessage({ data: { module, packet } })
        }
      }
      terminate() { terminated++ }
    })
    const opening = start(config).catch((e) => e.code)
    const c = phase === 'startup' ? null : (await opening).controller
    const pending = phase === 'command' && c.send(c.getSnapshot().stock.actions[0]).catch((e) => e.code)
    tick(4000)
    view.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }))
    tick(60000)
    assert.equal(terminated, 0)
    view.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
    tick(deadline - 4001)
    assert.equal(terminated, 0)
    tick(1)
    assert.equal(terminated, 1)
    if (c) assert.deepEqual(c.getSnapshot(), {})
    else assert.equal(await opening, 'TIMEOUT')
    if (pending) assert.equal(await pending, 'TIMEOUT')
  })
}
