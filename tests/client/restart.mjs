// Kill the only server. Keep all tabs, Workers and renderers mounted.
import assert from 'node:assert/strict'
import { suite, click, button, input, dialog, amount, metric, until, shot } from './support.mjs'

const id = (p) => p.locator('body').getAttribute('data-engine')
const clock = (p) => p.locator('[data-part=live]').getAttribute('data-clock')
const health = (p) => p.locator('#health').evaluate(el => ({
  online: el.dataset.online, label: el.textContent.trim(),
}))
const tally = (p, n) => p.getByText('총 ' + n + '명 참여', { exact: true }).waitFor()
const init = (p) =>
  p.evaluate(
    () => performance.getEntriesByType('mark').filter((e) => e.name.startsWith('kkwari.instance.')).length,
  )

await suite(
  async ({ name, create, logs, db, gallery, start, stop }) => {
    const [room, p, shared, other, wall] = await Promise.all([
      create('seoyun', 'room'),
      create('seoyun', 'shop?transport=sse'),
      create('seoyun', 'shared'),
      create('daon', 'vote?transport=sse'),
      create('wall', 'wall'),
    ])
    const pages = [room, p, shared, other, wall]
    const facts = () => Promise.all(pages.map(id))
    const inits = () => Promise.all(pages.map(init))
    const ids = await facts(),
      wasm = await inits()
    await click(room, '장바구니에 담기')
    await amount(room, 31000)
    await amount(p, 31000)
    await shared.locator('#react .details button').click()
    await tally(other, 1)
    await tally(wall, 1)
    const before = db(),
      ballot = gallery()
    const connectivity = [await health(shared)]
    await stop()
    await Promise.all([room, p].map((page) => page.locator('#network').waitFor()))
    await shared.locator('#health[data-online=false]').waitFor()
    connectivity.push(await health(shared))
    await until(
      async () => (await shared.locator('.details button').count()) === 0,
      'no ballot offers while unavailable',
    )
    await until(async () => (await other.locator('article').count()) === 0, 'no stale vote while unavailable')
    await click(p, '주문하기')
    await dialog(p, '주문 확인').waitFor({ timeout: 1400 })
    await click(p, '수량 수정')
    await dialog(p, '주문 확인').waitFor({ state: 'detached', timeout: 1400 })
    await amount(room, 31000)
    await shot(room, 'room-reconnect')
    const cursor = await clock(room)
    const n = logs().length
    const t = performance.now()
    await start()
    await Promise.all([room, p].map((page) => page.locator('#network').waitFor({ state: 'hidden' })))
    await until(async () => (await clock(room)) !== cursor, 'clock after real restart')
    await Promise.all([tally(other, 1), tally(wall, 1), shared.locator('#equal[data-match=true]').waitFor()])
    const resumeMs = Math.round(performance.now() - t)
    connectivity.push(await health(shared))
    assert.deepEqual(connectivity, [
      { online: 'true', label: '연결됨' },
      { online: 'false', label: '재연결 중' },
      { online: 'true', label: '연결됨' },
    ])
    assert.deepEqual(await facts(), ids, 'same tab Worker IDs')
    assert.deepEqual(db(), before)
    assert.deepEqual(gallery(), ballot)
    const reconnected = logs().slice(n)
    assert.ok(reconnected.every((x) => x.kind === 'GET'))
    const sources = reconnected
      .filter((x) => /\/(stream|socket)$/.test(x.path))
      .map((x) => x.path)
      .sort()
    assert.deepEqual(
      sources,
      [
        '/v1/changes/socket',
        '/v1/changes/stream',
        '/v1/live/stream',
        '/v1/gallery/socket',
        '/v1/gallery/stream',
        '/v1/gallery/stream',
      ].sort(),
    )
    const again = await inits()
    assert.deepEqual(again, wasm, 'reconnect must not reinstantiate Wasm')
    console.error(name, 'resume', resumeMs, 'ms; Wasm initializations', wasm.join(','), '→', again.join(','))
    await click(p, '블루 가든 한 장 더하기')
    await amount(room, 56000)
    await input(room, '게시글 내용').fill('다시 연결한 뒤의 첫 글')
    await click(room, '게시하기')
    await metric(room, 'actionCount', 1)
    await other.locator('article[data-sku=coast] button').click()
    await tally(wall, 2)
    await shared.getByText('총 2명 · 내 선택 블루 가든', { exact: true }).first().waitFor()
    assert.deepEqual(gallery().Votes, { seoyun: 'blue', daon: 'coast' })
    assert.equal(db().Carts.seoyun.Items.blue, 2)
    assert.equal(db().Posts.filter((p) => p.Body === '다시 연결한 뒤의 첫 글').length, 1)
    assert.equal(logs().filter((x) => x.path === '/v1/cart' && x.kind === 'PUT').length, 2)
    assert.equal(logs().filter((x) => x.kind === 'WS').length, 1)
    assert.equal(logs().filter((x) => x.kind === 'POST' && x.path === '/v1/gallery/command').length, 1)
    return { resumeMs, sources, connectivity, workersUnchanged: true, before: wasm, after: again, replays: 0 }
  },
  { restart: true, faults: ['socket', 'offline'] },
)
