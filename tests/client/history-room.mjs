// Two independent screens, a single room controller and a real Worker.
// Only gate responses produced by Go. Do not inject a store row or receipt.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { click, dialog } from './support.mjs'
import { gate } from './network.mjs'

const screen = fileURLToPath(new URL('./history-screen.mjs', import.meta.url))
export async function queryRoom({ context, create, db, logs }) {
  await context.addInitScript(() => {
    // The Document boot check does not promise Worker-only helpers.
    Object.defineProperty(AbortSignal, 'any', { value: undefined })
    Object.defineProperty(AbortSignal, 'timeout', { value: undefined })
  })
  const room = await create('seoyun', 'room')
  const saved = db().Orders.filter((o) => o.Account === 'seoyun')
  const expected = [saved.length, saved.at(-1).Number]
  const reads = () => logs().filter((r) => r.kind === 'GET' && r.path === '/v1/orders').length
  const popup = dialog(room, '내 주문')
  await room.route('**/assets/summary-*.js', (r) =>
    r.fulfill({ contentType: 'text/javascript', path: screen }))
  await room.getByLabel('라이브 룸 화면', { exact: true }).selectOption('both')
  await room.getByText('추가 주문 조회 화면', { exact: true }).waitFor()
  await room.getByRole('navigation').getByRole('link', { name: '스토어' }).click()
  await click(room, '내 주문')
  const actions = await room.evaluate(() => globalThis.historyProbe.actions())
  assert.ok(actions.includes('market.read'))
  assert.ok(!actions.includes('market.history'))
  const held = []
  const begin = () => room.evaluate(() => globalThis.historyProbe.begin())
  const result = (i) => room.evaluate((i) => globalThis.historyProbe.result(i), i)
  async function hold(start) {
    const response = await gate(room, '**/v1/orders', { mayCancel: true })
    held.push(response)
    await start()
    await response.captured()
    return response
  }
  const offset = reads()
  try {
    for (let i = 0; i < 4; i++) await hold(begin)
    await click(popup, '전체 주문 보기')
    await popup.getByRole('alert').filter({ hasText: '동시에 조회' }).waitFor({ timeout: 1800 })
    assert.equal(reads() - offset, 4)
    const replacement = await room.evaluate(() => {
      globalThis.historyProbe.cancel(0)
      return globalThis.historyProbe.begin()
    })
    assert.equal(await result(0), 'CANCELLED')
    assert.deepEqual(await result(replacement), expected)
    assert.equal(reads() - offset, 5)

    const dismissed = await hold(() => click(popup, '처음부터 다시 조회'))
    await click(popup, '닫기')
    await popup.waitFor({ state: 'detached' })
    assert.deepEqual(await result(await begin()), expected)
    await dismissed.release()
    for (const i of [3, 2, 1]) {
      await held[i].release()
      assert.deepEqual(await result(i), expected)
    }
    await held[0].release()
    assert.equal(await room.evaluate(() => globalThis.historyProbe.unchanged()), true)
    assert.equal(reads() - offset, 7)

    // Keep two more readers pending across a genuine 401 in the popup.
    const pending = []
    for (let i = 0; i < 2; i++) await hold(async () => pending.push(await begin()))
    await room.route('**/v1/orders', (route) => route.continue({
      headers: { ...route.request().headers(), authorization: 'invalid-demo-header' },
    }), { times: 1 })
    const denied = room.waitForResponse((r) => r.url().endsWith('/v1/orders') && r.status() === 401)
    await click(room, '내 주문')
    await click(popup, '전체 주문 보기')
    await denied
    await room.locator('body[data-runtime=revoked]').waitFor()
    for (const i of pending) assert.equal(await result(i), 'FORBIDDEN')
    const ended = reads()
    assert.equal(await result(await begin()), 'FORBIDDEN')
    assert.equal(reads(), ended)
  } finally {
    for (const response of held) await response.release()
  }
  assert.equal(await room.evaluate(() => globalThis.historyProbe.actions()), undefined)
  assert.equal(await room.locator('[data-order],[data-total],[data-metric],article').count(), 0)
  assert.deepEqual(db().Orders.filter((o) => o.Account === 'seoyun'), saved)
  return { concurrent: 4, overflowHttp: 0, replaced: true, denied: 401, discarded: 2 }
}
