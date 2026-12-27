import { test } from 'node:test'
import assert from 'node:assert/strict'
import { connectionState } from '../../runtime/controller.mjs'

test('channel status is a read-only Reader with the same staged lifetime as the app', async () => {
  const status = connectionState({ feed: 'online', shop: 'online' })
  const { reader } = status
  assert.equal(reader.send, undefined)
  assert.equal(reader.update, undefined)
  const log = []
  const off = reader.watch((value) => log.push(value?.feed))
  assert.throws(() => {
    reader.getSnapshot().feed = 'bad'
  }, TypeError)
  status.update({ feed: 'reconnecting', shop: 'online' })
  const late = []
  reader.watch((value) => late.push(value?.feed))
  assert.deepEqual(late, ['reconnecting'])
  const changes = reader.changes()
  assert.equal((await changes.next()).value.feed, 'reconnecting')
  const finish = status.retire()
  assert.equal(reader.getSnapshot(), undefined)
  assert.equal(reader.getServerSnapshot(), undefined)
  assert.equal(status.retire(), undefined)
  status.update({ feed: 'online', shop: 'online' })
  assert.deepEqual(log, ['online', 'reconnecting'])
  finish()
  off()
  assert.deepEqual(log, ['online', 'reconnecting', undefined])
  assert.deepEqual(late, ['reconnecting', undefined])
  assert.deepEqual(await changes.next(), { value: undefined, done: false })
  assert.equal((await changes.next()).done, true)
  const last = []
  reader.watch((v) => last.push(v))
  assert.deepEqual(last, [undefined])
})

test('a reentrant close cancels an asynchronous status renderer and discards queued updates', async () => {
  const status = connectionState({ feed: 'online' })
  const seen = []
  const work = Promise.withResolvers()
  const { reader } = status
  const signals = []
  reader.watchLatest(
    async (_, signal) => {
      signals.push(signal)
      await work.promise
      return 1
    },
    (x) => seen.push(x),
  )
  reader.watch((value) => {
    if (value?.feed === 'reconnecting') {
      status.update({ feed: 'online' })
      status.retire()()
    }
  })
  status.update({ feed: 'reconnecting' })
  work.resolve()
  await new Promise((resolve) => setImmediate(resolve))
  assert(signals.length > 0 && signals.every((signal) => signal.aborted))
  assert(seen.length > 0 && seen.every((x) => x === undefined))
  assert.equal(reader.getSnapshot(), undefined)
})
