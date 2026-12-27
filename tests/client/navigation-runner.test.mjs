import assert from 'node:assert/strict'
import test from 'node:test'
import { launch } from '../../scripts/browser.mjs'
import { finishNavigation } from './platform/finish-navigation.mjs'

test('window control cannot modify other browsers or custom executables', async () => {
  for (const [name, options] of [
    ['chromium', {}],
    ['firefox', {}],
    ['webkit', { headless: false }],
    ['webkit', { executablePath: 'custom-browser' }],
  ]) {
    await assert.rejects(launch(name, { ...options, noWindowAnimation: true }), /headless macOS WebKit/)
  }
})

function observe(t) {
  const calls = []
  const previous = process.exitCode
  t.after(() => {
    process.exitCode = previous
  })
  t.mock.method(console, 'log', (value) => calls.push(JSON.parse(value)))
  t.mock.method(console, 'error', (stage) => calls.push('error ' + stage))
  const resource = (name, fail = false) => ({
    async close() {
      calls.push(name)
      if (fail) throw Error('fixture')
    },
  })
  return { calls, resource }
}

test('a failed page is reported before closing Go and the browser without the wedged context', async (t) => {
  const { calls, resource } = observe(t)
  const expected = { ok: false, stage: 'goto', attempt: 64, requests: 0 }
  await finishNavigation({ ...expected }, resource('browser', true), resource('context'), resource('server'))
  assert.deepEqual(calls, [expected, 'browser', 'server', 'error browser.close'])
  assert.equal(process.exitCode, 1)
})

test('a cleanup failure prevents a completed navigation from being published as successful', async (t) => {
  const { calls, resource } = observe(t)
  await finishNavigation(
    { ok: true, completed: 90 },
    resource('browser'),
    resource('context', true),
    resource('server'),
  )
  assert.deepEqual(calls, [
    'context',
    'error context.close',
    'browser',
    'server',
    { ok: false, completed: 90, cleanup: ['context.close'] },
  ])
  assert.equal(process.exitCode, 1)
})
