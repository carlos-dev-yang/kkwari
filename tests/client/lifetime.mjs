// Replace only the room summary in an isolated test renderer. The actual
// Worker, Wasm, Go, peer tab, and authority refusal all use the shipped build.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { suite, click, input, until, amount } from './support.mjs'

const screen = fileURLToPath(new URL('./lifetime-screen.mjs', import.meta.url))

await suite(
  async ({ create, db, logs }) => {
    const room = await create('seoyun', 'room')
    const peer = await create('seoyun', 'shop')
    await room.route('**/assets/summary-*.js', (route) =>
      route.fulfill({ contentType: 'text/javascript', path: screen }))
    const attach = (value) => room.getByLabel('라이브 룸 화면', { exact: true }).selectOption(value)
    const job = (index, expected) => until(
      () => room.evaluate(([i, n]) => globalThis.displayProbe?.jobs[i]?.amount === n, [index, expected]),
      'preparation ' + index + ' for ' + expected,
    )
    const release = (i) => room.evaluate((i) => globalThis.displayProbe.jobs[i].release(), i)
    const printed = (n) => room.locator('[data-prepared]').filter({ hasText: new RegExp('^' + n + '$') }).waitFor()
    const storeReads = () => logs().filter((x) => x.path === '/v1/store' && x.kind === 'GET').length
    await attach('both')
    await job(0, 0)
    await release(0)
    await printed(0)
    await click(peer, '블루 가든 담기')
    await job(1, 31000)
    await click(peer, '블루 가든 한 장 더하기')
    await job(2, 56000)
    await release(2)
    await printed(56000)
    await release(1)
    assert.equal(await room.locator('[data-prepared]').textContent(), '56000')

    await click(peer, '블루 가든 한 장 빼기')
    await job(3, 31000)
    await attach('off')
    await room.getByText('화면 구독 0개', { exact: true }).waitFor()
    await click(peer, '블루 가든 한 장 더하기')
    await amount(peer, 56000)
    await until(() => room.evaluate(() => globalThis.displayProbe.peek() === 56000), 'received with no UI')
    const reads = storeReads()
    await attach('both')
    await job(4, 56000)
    await release(4)
    await printed(56000)
    await release(3)
    const reattachReads = storeReads() - reads
    assert.equal(reattachReads, 0)
    assert.equal(await room.locator('[data-prepared]').textContent(), '56000')

    await click(peer, '블루 가든 한 장 빼기')
    await job(5, 31000)
    assert.equal(await room.evaluate(() => globalThis.displayProbe.retain()), 31000)
    const before = db()
    await room.route('**/v1/posts', (route) =>
      route.continue({ headers: { ...route.request().headers(), authorization: 'invalid-demo-header' } }),
      { times: 1 })
    await input(room, '게시글 내용').fill('권한 확인용')
    const denied = room.waitForResponse((r) => r.url().endsWith('/v1/posts') && r.status() === 401)
    await click(room, '게시하기')
    const status = (await denied).status()
    await room.locator('body[data-runtime=revoked]').waitFor()
    await release(5)
    const count = logs().length
    const retired = await room.evaluate(async () => {
      // Count attempts even if the browser silently drops a message on a
      // closed port. Always forward the message to its original destination.
      let messages = 0
      const restore = [Worker, MessagePort].map(({ prototype }) => {
        const post = prototype.postMessage
        prototype.postMessage = function (...args) {
          messages++
          return Reflect.apply(post, this, args)
        }
        return () => { prototype.postMessage = post }
      })
      try {
        const report = await globalThis.displayProbe.afterDenial()
        return { ...report, messages }
      } finally {
        for (const undo of restore) undo()
      }
    })
    assert.deepEqual(retired.first, [true])
    assert.equal(retired.cleared, true)
    assert.equal(retired.messages, 0)
    assert.deepEqual(retired.attempts, ['FORBIDDEN', 'FORBIDDEN', 'FORBIDDEN'])
    retired.requests = logs().slice(count).length
    assert.equal(retired.requests, 0)
    const result = await room.evaluate(() => ({
      rendered: globalThis.displayProbe.rendered,
      cancelled: globalThis.displayProbe.jobs.map((j) => j.signal.aborted),
      cleared: globalThis.displayProbe.peek() === undefined,
    }))
    assert.deepEqual(result.rendered, [0, 56000, 56000])
    assert.deepEqual(result.cancelled, Array(6).fill(true))
    assert.ok(result.cleared)
    assert.equal(await room.locator('[data-prepared]').count(), 0)
    assert.deepEqual(db(), before)
    assert.equal(logs().filter((x) => x.path === '/v1/cart' && x.kind === 'PUT').length, 5)
    assert.equal(logs().filter((x) => x.path === '/v1/session').length, 2)
    const staleCommits = result.rendered.filter((n) => n === 31000).length
    return { ...result, staleCommits, reattachReads, denied: status, retired }
  },
  { faults: ['denied'] },
)
