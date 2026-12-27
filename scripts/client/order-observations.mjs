import assert from 'node:assert/strict'

// One cart write, session, two reads and one recovery check were delivered.
// The two deliberately lost responses never count as delivered.
export function countInterrupted(paths) {
  assert.ok(Array.isArray(paths), 'Missing request records after HTTP 200')
  const received = ['/v1/cart', '/v1/session', '/v1/store', '/v1/store', '/v1/store/operations/:id']
  for (const path of paths) {
    const index = received.indexOf(path)
    assert.ok(index !== -1, 'Unexpected request after HTTP 200')
    received.splice(index, 1)
  }
  return paths.length
}

// Compare each trial independently. A matching total would miss a reply
// belonging to the competing order or a pair of offsetting price errors.
export function inspectOrderResult({ mode, storage }) {
  assert.ok(['kept', 'detached', 'other'].includes(mode), 'Unknown order comparison mode')
  const count = mode === 'other' ? 2 : 1
  assert.deepEqual(storage, {
    amountsKrw: Array(count).fill(56000),
    orderPosts: count,
    receipts: count,
    lookups: 2,
    confirmedPosition: 1,
  }, 'Expected the original order and the exact Go records for ' + mode)
  return storage.amountsKrw.length
}
