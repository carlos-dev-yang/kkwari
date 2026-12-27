// Force two real replies to disappear. Re-attaching views must neither
// confirm nor replay a vote. Only the advertised recovery read may run.
import assert from 'node:assert/strict'
import { suite, click, button, until, shot } from './support.mjs'
await suite(
  async ({ create, gallery, logs }) => {
    const [shared, wall] = await Promise.all([
      create('seoyun', 'shared?transport=sse'),
      create('wall', 'wall'),
    ])
    const submitted = [],
      results = []
    const command = '**/v1/gallery/command'
    let error
    await shared.route(command, async (route) => {
      try {
        submitted.push(route.request().postDataJSON().kind)
        const r = await route.fetch({ maxRetries: 0, maxRedirects: 0 })
        assert.equal(r.status(), 200)
        assert.equal((await r.json()).kind, 'result')
        results.push(r.status())
        if (results.length <= 2) await route.abort('connectionreset')
        else await route.fulfill({ response: r })
      } catch (e) {
        error = e
        await route.abort().catch(() => {})
      }
    })
    const again = button(shared, '다시 확인')
    await shared.locator('#vue .details button').click()
    await until(() => error || results.length >= 2, 'two confirmed replies')
    if (error) throw error
    await wall.getByText('총 1명 참여', { exact: true }).waitFor()
    await shared
      .locator('#answer')
      .filter({ hasText: /결과 확인 필요|저장 여부 미확인/ })
      .waitFor()
    await again.waitFor({ timeout: 2000 })
    assert.equal(await shared.locator('.details button:enabled').count(), 0)
    await click(shared, '모두 분리')
    await shared.getByText('구독 0개', { exact: true }).waitFor()
    assert.equal(await again.count(), 0)
    await click(shared, '모두 연결')
    await shared.locator('#equal[data-match=true]').waitFor()
    await again.waitFor()
    assert.deepEqual(submitted, ['cast', 'status'])
    await shot(shared, 'vote-check')
    await again.click()
    await until(
      async () => (await shared.getByText('총 1명 · 내 선택 여름의 해안', { exact: true }).count()) === 3,
      'resolved once',
    )
    assert.deepEqual(submitted, ['cast', 'status', 'status'])
    assert.deepEqual(results, [200, 200, 200])
    assert.deepEqual(gallery().Votes, { seoyun: 'coast' })
    assert.equal(gallery().Receipts.length, 1)
    assert.equal(await again.count(), 0)
    assert.equal(logs().filter((x) => x.path === '/v1/gallery/command').length, 3)
    return { submitted, accepted: 1, discardedResponses: 2, reattachCommands: 0 }
  },
  { faults: ['reset'] },
)
