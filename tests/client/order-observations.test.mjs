import assert from 'node:assert/strict'
import test from 'node:test'
import { inspectOrderResult, countInterrupted } from '../../scripts/client/order-observations.mjs'

test('a browser abort after 200 must correspond to a delivered Worker response', () => {
  assert.equal(countInterrupted([]), 0)
  assert.equal(countInterrupted(['/v1/cart', '/v1/store', '/v1/store']), 3)
  for (const bad of [
    undefined, '/v1/store', [false], ['/v1/orders'], ['/v1/session', '/v1/session'],
    ['/v1/store', '/v1/store', '/v1/store'],
  ]) assert.throws(() => countInterrupted(bad), /after HTTP 200/)
})

// Independent of the Chromium runner, its Go logs and previously recorded runs.
const one = { amountsKrw: [56000], orderPosts: 1, receipts: 1, lookups: 2, confirmedPosition: 1 }
const two = { ...one, amountsKrw: [56000, 56000], orderPosts: 2, receipts: 2 }

test('the comparison retains per-order amounts and the original submission in all three modes', () => {
  for (const mode of ['kept', 'detached']) assert.equal(inspectOrderResult({ mode, storage: one }), 1)
  assert.equal(inspectOrderResult({ mode: 'other', storage: two }), 2)
})

test('reject wrong storage, a missing observation or a later receipt for an identical amount', () => {
  for (const run of [
    { mode: 'kept' },
    { mode: 'other', storage: one },
    { mode: 'detached', storage: two },
    { mode: 'other', storage: { ...two, confirmedPosition: 2 } },
    { mode: 'other', storage: { ...two, amountsKrw: [55000, 57000] } },
    { mode: 'kept', storage: { ...one, amountsKrw: ['56000'] } },
    { mode: 'kept', storage: { ...one, orderPosts: 2 } },
    { mode: 'other', storage: { ...two, receipts: 1 } },
    { mode: 'other', storage: { ...two, lookups: 1 } },
  ]) assert.throws(() => inspectOrderResult(run), assert.AssertionError)
})
