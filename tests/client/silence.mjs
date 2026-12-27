// Elapsed time, default watchdogs. SIGSTOP holds the TCP connections open.
// The browser and the Worker continue to run with their normal clocks.
import assert from 'node:assert/strict'
import { suite, until, click, button, amount, dialog } from './support.mjs'
import { setTimeout as wait } from 'node:timers/promises'

const instances = (pages) =>
  Promise.all(
    pages.map((p) =>
      p.evaluate(() => [
        document.body.dataset.engine,
        performance.getEntriesByType('mark').filter((e) => e.name.startsWith('kkwari.instance.')).length,
      ]),
    ),
  )
await suite(
  async ({ create, signal, db, gallery, logs }) => {
    const pages = await Promise.all([
      create('seoyun', 'room'),
      create('seoyun', 'shop?transport=sse'),
      create('seoyun', 'shared'),
      create('wall', 'wall'),
    ])
    const [room, shop, vote, wall] = pages
    await click(shop, '블루 가든 담기')
    await amount(shop, 31000)
    await amount(room, 31000)
    await vote.locator('#vue .details button').click()
    await wall.getByText('총 1명 참여', { exact: true }).waitFor()
    await vote.getByText('제출 시점 1명', { exact: true }).waitFor()
    const before = await instances(pages)
    const prior = [db(), gallery()]
    const offset = logs().length
    const began = performance.now()
    const clock = () => room.locator('[data-part=live]').getAttribute('data-clock')
    let lost, checked
    assert.ok(signal('SIGSTOP'))
    try {
      await Promise.all(pages.map((p) => p.locator('#network').waitFor({ timeout: 34000 })))
      await vote.locator('#health[data-online=false]').waitFor()
      await until(
        async () => (await vote.locator('.details button').count()) === 0,
        'no disconnected controls',
      )
      await until(
        async () => (await wall.locator('article').count()) === 0,
        'wall no longer advertises live data',
      )
      lost = Math.round(performance.now() - began)
      await click(shop, '주문하기')
      const review = dialog(shop, '주문 확인')
      await review.waitFor({ timeout: 2000 })
      await amount(review, 31000)
      await click(review, '수량 수정')
      await review.waitFor({ state: 'detached', timeout: 2000 })
      assert.ok(await button(shop, '주문하기').isEnabled())
      assert.equal(await shop.locator('[data-counter=ws]').textContent(), '0')
      await click(shop, '전송 기록')
      const labels = await shop.locator('#kkwari-monitor li span:last-child').allTextContents()
      assert.ok(labels.includes('market.review') && labels.includes('market.back'))
      await click(shop, '전송 기록 닫기')
      const since = performance.now() - began
      if (since < 25000) await wait(25000 - since)
      checked = await clock()
      assert.deepEqual(logs().slice(offset), [])
      assert.deepEqual(await instances(pages), before)
    } finally {
      signal('SIGCONT')
    }
    const online = performance.now()
    await Promise.all(pages.map((p) => p.locator('#network').waitFor({ state: 'hidden' })))
    await until(async () => (await clock()) !== checked, 'fresh sample after full silence')
    await vote.locator('#equal[data-match=true]').waitFor()
    await vote.getByText('총 1명 · 내 선택 여름의 해안', { exact: true }).first().waitFor()
    await wall.getByText('총 1명 참여', { exact: true }).waitFor()
    const resumeMs = Math.round(performance.now() - online)
    assert.deepEqual(await instances(pages), before)
    assert.deepEqual([db(), gallery()], prior)
    const network = logs().slice(offset)
    assert.ok(network.length > 0)
    assert.ok(
      network.every(
        (e) =>
          e.kind === 'GET' &&
          [
            '/v1/session',
            '/v1/gallery/socket',
            '/v1/gallery/stream',
            '/v1/live/stream',
            '/v1/changes/stream',
            '/v1/changes/socket',
          ].includes(e.path),
      ),
    )
    const reopens = network
      .filter((e) => e.path !== '/v1/session')
      .map((e) => e.path)
      .sort()
    assert.deepEqual(
      reopens,
      [
        '/v1/gallery/socket',
        '/v1/gallery/stream',
        '/v1/live/stream',
        '/v1/changes/stream',
        '/v1/changes/socket',
      ].sort(),
    )
    const peer = await create('daon', 'vote')
    await peer.locator('article[data-sku=blue] button').click()
    await wall.getByText('총 2명 참여', { exact: true }).waitFor()
    await vote.getByText('총 2명 · 내 선택 여름의 해안', { exact: true }).first().waitFor()
    assert.deepEqual(gallery().Votes, { seoyun: 'coast', daon: 'blue' })
    assert.equal(gallery().Receipts.length, 2)
    return {
      stoppedMs: Math.round(online - began),
      detectedMs: lost,
      resumeMs,
      reopens,
      rechecks: network.length - reopens.length,
      writesDuringRecovery: 0,
      workerReplacements: 0,
      remoteVote: true,
    }
  },
  { faults: ['socket', 'offline', 'reset', 'frozen'] },
)
