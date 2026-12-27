// Change the external link while the exact Worker, port and task stay live.
import assert from 'node:assert/strict'
import { suite, click, until, shot } from './support.mjs'
import { gate } from './network.mjs'

const signature = (pages) =>
  Promise.all(
    pages.map((p) =>
      p.evaluate(() => [
        document.body.dataset.engine,
        performance.timeOrigin,
        performance.getEntriesByName('kkwari.instance.gallery').length,
      ]),
    ),
  )
const picker = (p) => p.getByLabel('전송 방식')
const chosen = async (p, mode) => {
  await p.locator('body[data-transport=' + mode + ']').waitFor({ state: 'attached' })
  await until(
    async () => (await picker(p).isEnabled()) && (await picker(p).inputValue()) === mode,
    mode + ' in effect',
  )
}
const switchTo = async (p, mode) => {
  await picker(p).selectOption(mode)
  await chosen(p, mode)
}
const tally = (p, n) => p.getByText('총 ' + n + '명 참여', { exact: true }).waitFor()
const observe = (p, n) => p.getByText('구독 ' + n + '개', { exact: true }).waitFor()
const same = (p, word) =>
  until(
    async () =>
      (await p.locator('#equal[data-match=true]').count()) === 1 &&
      (await p
        .locator('.details p')
        .filter({ hasText: '총 2명 · 내 선택 ' + word })
        .count()) === 3,
    'consistent ' + word,
  )
await suite(
  async ({ create, logs, gallery }) => {
    const pages = await Promise.all([
      create('seoyun', 'shared'),
      create('daon', 'vote'),
      create('curator', 'host'),
      create('wall', 'wall'),
    ])
    const [p, other, host, wall] = pages
    const before = await signature(pages)
    const vote = (sku) => other.locator('article[data-sku=' + sku + '] button').click()
    const sends = () =>
      logs()
        .filter((x) => x.actor === 'seoyun' && (x.kind === 'WS' || x.kind === 'POST'))
        .map((x) => x.kind)
    const links = () =>
      logs()
        .filter((x) => x.actor === 'seoyun' && x.kind === 'GET' && x.path.startsWith('/v1/gallery/'))
        .map((x) => x.path)
    const epoch = async () => Number(await p.locator('#wire').getAttribute('data-version'))
    await p.locator('#react .details button').click()
    await p.getByText('제출 시점 1명', { exact: true }).waitFor()
    await click(p, '모두 분리')
    await observe(p, 0)
    await switchTo(p, 'sse')
    assert.deepEqual(await signature(pages), before)
    await observe(p, 0)
    await vote('sun')
    await until(
      async () => (await epoch()) === gallery().Revision && Object.keys(gallery().Votes).length === 2,
      'new tally while detached',
    )
    await p.getByText('제출 시점 1명', { exact: true }).waitFor()
    await click(p, '모두 연결')
    await same(p, '블루 가든')
    assert.deepEqual(sends(), ['WS'])

    const reply = await gate(p, '**/v1/gallery/command')
    try {
      await p.locator('#vue .details button').click()
      await reply.captured()
      await picker(p).selectOption('ws')
      await p.getByText('제출한 작업을 확인한 뒤 전송 방식을 바꿔 주세요.', { exact: true }).waitFor()
      await chosen(p, 'sse')
      assert.deepEqual(sends(), ['WS', 'POST'])
    } finally {
      await reply.release()
    }
    await same(p, '여름의 해안')
    await p.getByText('제출 시점 2명', { exact: true }).waitFor()
    const missing = await gate(p, '**/v1/session', { drop: true })
    await picker(p).selectOption('ws')
    await missing.captured()
    await missing.release()
    await p.getByText('전송 방식을 바꾸지 못했습니다. 기존 연결을 유지합니다.', { exact: true }).waitFor()
    await chosen(p, 'sse')
    await same(p, '여름의 해안')
    const fresh = await gate(p, '**/v1/session')
    try {
      const prior = await epoch()
      await picker(p).selectOption('ws')
      await fresh.captured()
      await vote('blue')
      await until(
        async () => (await epoch()) > prior && (await epoch()) === gallery().Revision,
        'receive while switching',
      )
      await same(p, '여름의 해안')
    } finally {
      await fresh.release()
    }
    await chosen(p, 'ws')
    assert.deepEqual(links(), ['/v1/gallery/socket', '/v1/gallery/stream', '/v1/gallery/socket'])
    await p.locator('#dom .details button').click()
    await same(p, '오후의 온도')
    await shot(p, 'changed-link')
    assert.deepEqual(sends(), ['WS', 'POST', 'WS'])
    await Promise.all([switchTo(other, 'sse'), switchTo(host, 'ws'), switchTo(wall, 'ws')])
    await vote('coast')
    await until(
      async () => (await epoch()) === gallery().Revision && gallery().Votes.daon === 'coast',
      'other actor changed over HTTP',
    )
    await Promise.all([tally(host, 2), tally(wall, 2)])
    await same(p, '오후의 온도')
    assert.deepEqual(gallery().Votes, { daon: 'coast', seoyun: 'sun' })
    assert.equal(gallery().Receipts.length, 6)
    assert.equal(logs().filter((x) => x.kind === 'POST' || x.kind === 'WS').length, 6)
    assert.deepEqual(await signature(pages), before)
    assert.ok(before.every(([, , n]) => n === 1))
    assert.deepEqual(await p.locator('#network').isHidden(), true)
    // A failed handshake and a real change of authority have different
    // consequences. Keep all labels, remove only this role's ballot grant.
    const cursor = logs().length
    await p.route(
      '**/v1/session',
      async (route) => {
        const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 })
        const data = await response.json()
        delete data.permissions.gallery
        await route.fulfill({ response, body: JSON.stringify(data) })
      },
      { times: 1 },
    )
    await picker(p).selectOption('sse')
    await p.locator('body[data-runtime=revoked]').waitFor()
    await p.getByText('접근 권한이 바뀌었습니다', { exact: true }).waitFor()
    assert.equal(await p.locator('#cards,#via,#kkwari-monitor').count(), 0)
    assert.deepEqual(
      logs()
        .slice(cursor)
        .filter((x) => x.actor === 'seoyun')
        .map((x) => x.path),
      ['/v1/session'],
    )
    assert.equal(gallery().Receipts.length, 6)
    return {
      links: links(),
      sends: sends(),
      detached: 0,
      swaps: 5,
      retained: pages.length,
      refusedBusy: 1,
      failedCandidate: 1,
      revoked: true,
      receipts: gallery().Receipts.length,
    }
  },
  { faults: ['reset'] },
)
