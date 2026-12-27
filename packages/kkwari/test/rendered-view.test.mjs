// This check also runs with Node alone. The separate web suite uses the installed Worker.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { expectView } from '../../../examples/renderers/test/browser.mjs'

test('agreement across every renderer cannot override a separately specified result', async () => {
  const expected = { controller: { count: 1 }, React: '1', Vue: '1', DOM: '1' }
  const wrong = { controller: { count: 2 }, React: '2', Vue: '2', DOM: '2' }
  await assert.rejects(() => expectView('add', () => wrong, expected, 0), {
    diff: { step: 'add', layer: 'controller', expected: { count: 1 }, actual: { count: 2 }, controller: { count: 2 } },
  })
})

test('each screen can format its own text but cannot enable an unavailable action', async () => {
  const controller = { copies: 12, approve: false }
  const expected = { controller, React: '12', Vue: '12 sheets', DOM: { text: '12장', approve: false } }
  const wrong = { ...expected, DOM: { text: '12장', approve: true } }
  await assert.rejects(() => expectView('open', () => wrong, expected, 0), {
    diff: { step: 'open', layer: 'DOM', expected: expected.DOM, actual: wrong.DOM, controller },
  })
  const frames = [wrong, expected]
  await expectView('update', () => frames.shift(), expected)
  assert.equal(frames.length, 0)
})
