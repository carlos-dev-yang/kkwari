// Two names are safe only when they resolve to the same owner, errors and
// capability issuers. Do not infer the expected API from either module.
import assert from 'node:assert/strict'
import test from 'node:test'
import * as sdk from '../../client/sdk.mjs'
import * as previous from '../../adapters/relay-stream.mjs'
import * as react from '../../adapters/react.mjs'
import * as vue from '../../adapters/vue.mjs'
import { connectTab } from '../../client/browser.mjs'
import { channel } from '../../runtime/controller.mjs'

test('the screen entry and UI bindings expose aliases without exposing the engine', () => {
  assert.deepEqual(Object.keys(sdk), [
    'KkwariError', 'RelayError', 'confirmed', 'guidance', 'readers', 'startKkwari', 'startRelay',
  ])
  assert.equal(sdk.startKkwari, sdk.startRelay)
  for (const binding of [react, vue]) {
    assert.deepEqual(Object.keys(binding), ['useKkwari', 'useRelay'])
    assert.equal(binding.useKkwari, binding.useRelay)
  }
  assert.notEqual(react.useKkwari, vue.useKkwari)
})

test('both framework names render the same Reader and forget its revoked value', async () => {
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { createSSRApp, h } = await import('vue')
  const { renderToString } = await import('vue/server-renderer')
  const owner = channel({ revision: '1', rows: [{ total: 31000 }], actions: [] })
  const total = owner.controller.select((view) => view.rows[0]?.total)
  const render = async (expected) => {
    for (const key of ['useKkwari', 'useRelay']) {
      const Panel = () => createElement('output', null, react[key](total))
      assert.equal(renderToStaticMarkup(createElement(Panel)), expected)
      const app = createSSRApp({
        setup() {
          const value = vue[key](total)
          return () => h('output', value.value)
        },
      })
      assert.equal(await renderToString(app), expected)
    }
  }
  await render('<output>31000</output>')
  owner.end('FORBIDDEN')
  await render('<output></output>')
})

test('both stream imports share a protocol, functions and the browser error constructor', async () => {
  const current = await import('../../adapters/kkwari-stream.mjs')
  const keys = [
    'KkwariError', 'RelayError', 'openApp', 'openRealtime', 'openStream', 'openWorkerStream',
    'streamProtocol', 'viewProtocol',
  ]
  assert.deepEqual(Object.keys(current), keys)
  assert.deepEqual(Object.keys(previous), keys)
  for (const key of keys) assert.equal(previous[key], current[key], key)
  assert.equal(current.streamProtocol, 'relay.stream/2')
  assert.equal(current.viewProtocol, 'relay.view/1')
  assert.equal(current.KkwariError, sdk.KkwariError)
  assert.equal(previous.RelayError, sdk.KkwariError)
  assert.throws(() => previous.openRealtime({}), errorIs('INVALID_INPUT'))
})

function errorIs(code) {
  return (error) => {
    assert.ok(error instanceof sdk.KkwariError && error instanceof sdk.RelayError)
    assert.equal(error.name, 'KkwariError')
    assert.equal(error.code, code)
    return true
  }
}

test('both imports reject invalid options before starting a document', async () => {
  assert.equal(sdk.KkwariError, sdk.RelayError)
  assert.equal(sdk.KkwariError.name, 'KkwariError')
  for (const start of [sdk.startKkwari, sdk.startRelay]) {
    await assert.rejects(start('unknown'), errorIs('INVALID_INPUT'))
    await assert.rejects(start('shop', { transport: 'ws', origin: '/other' }), errorIs('INVALID_INPUT'))
    await assert.rejects(start('shop', { grants: ['customer'] }), errorIs('INVALID_INPUT'))
    await assert.rejects(start('shop', { grants: undefined }), errorIs('INVALID_INPUT'))
  }
})

test('the release handshake stays inside the port', async (t) => {
  const worker = { terminate() {} }
  const diagnostics = []
  const tab = connectTab(worker, (event) => diagnostics.push(event))
  t.after(tab.close)
  const identity = { actor: 'user', accounts: [], links: [] }
  worker.onmessage({ data: { type: 'ready', tab: 'one', identity, release: undefined } })
  assert.equal(await tab.ready, identity)
  assert.deepEqual(diagnostics, [{ type: 'ready', tab: 'one', identity }])
})

test('a failed Worker constructor cannot acquire the same document twice', async (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'Worker')
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'Worker', descriptor)
    else delete globalThis.Worker
  })
  let attempts = 0, nested
  globalThis.Worker = class {
    constructor() {
      if (++attempts === 1) nested = sdk.startRelay('shop').catch((e) => e.code)
      throw Error('Worker unavailable')
    }
  }
  // A rejected option must not start a different screen before validation
  // finishes, or leak the exception of a getter as an untyped failure.
  let reads = 0
  for (const [start, alternate] of [[sdk.startKkwari, sdk.startRelay], [sdk.startRelay, sdk.startKkwari]]) {
    const options = {
      get transport() {
        reads++
        void alternate('wall').catch(() => {})
        return 'unsupported'
      },
    }
    await assert.rejects(start('shop', options), errorIs('INVALID_INPUT'))
    assert.equal(reads, 0)
    assert.equal(attempts, 0)
    await assert.rejects(start('shop', { get observe() { throw Error('unexpected') } }), errorIs('INVALID_INPUT'))
  }
  const original = await sdk.startRelay('shop').catch((e) => e.code)
  assert.equal(original, 'WORKER_FAILED')
  assert.equal(await nested, 'DUPLICATE_OWNER')
  await assert.rejects(sdk.startKkwari('shop'), errorIs('DUPLICATE_OWNER'))
  assert.equal(attempts, 1)
})
