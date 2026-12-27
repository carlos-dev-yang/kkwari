// Read committed DOM, Go's command log and durable tally independently.
import assert from 'node:assert/strict'
import { suite, click, button, until, shot } from './support.mjs'
import { totals } from './expect.mjs'

const vote = (p, key) => p.locator('article[data-sku="' + key + '"] button')
const select = (p, mode) => p.getByLabel('화면 방식').selectOption(mode)
const observers = (p, n) => p.getByText('구독 ' + n + '개', { exact: true }).waitFor()
const match = (p) => p.locator('#equal[data-match=true]').waitFor()
const seq = async (p) => Number((await p.locator('#wire').innerText()).split(' ').at(-1))
const state = (pages, values) =>
  Promise.all(
    pages.map(async (p) => {
      const counts = values.map((v) => v[0]),
        total = counts.reduce((x, y) => x + y, 0)
      await p.getByText('총 ' + total + '명 참여', { exact: true }).waitFor()
      await until(
        async () =>
          JSON.stringify(await p.locator('article .line span').allTextContents()) ===
          JSON.stringify(counts.map((n) => n + '표')),
        'displayed votes ' + counts,
      )
      assert.deepEqual(
        await p.locator('article progress').evaluateAll((b) => b.map((n) => n.value)),
        values.map((v) => v[1]),
      )
    }),
  )
const keys = ['react', 'vue', 'dom']
const inspect = async (p, expected, choice) => {
  await observers(p, 3)
  await match(p)
  const n = expected.reduce((s, [v]) => s + v, 0)
  const label = '총 ' + n + '명 · 내 선택 ' + choice
  await until(
    async () => (await p.locator('.details p').filter({ hasText: label }).count()) === 3,
    'all cards: ' + label,
  )
  await p.locator('[data-sequence][aria-busy=false]').first().waitFor()
  await match(p)
  const cards = await p
    .locator('.details')
    .evaluateAll((ds) =>
      ds.map((el) => [el.querySelector('b').textContent, el.querySelector('progress').value]),
    )
  assert.deepEqual(
    cards,
    expected.map(([v, s]) => [v + '표', s]),
  )
  const versions = await p.locator('[data-sequence]').evaluateAll((ds) => ds.map((d) => d.dataset.sequence))
  assert.equal(versions.length, 3)
  assert.equal(new Set(versions).size, 1)
  return Number(versions[0])
}

await suite(async ({ name, create, logs, gallery }) => {
  const [shared, a, b, c, host, wall, twin] = await Promise.all([
    create('seoyun', 'shared'),
    create('seoyun', 'vote'),
    create('daon', 'vote?transport=sse'),
    create('seoyeon', 'vote'),
    create('curator', 'host'),
    create('wall', 'wall'),
    create('seoyun', 'shared?transport=sse'),
  ])
  const others = [a, b, c, host, wall]
  const empty = [
    [0, 0],
    [0, 0],
    [0, 0],
  ]
  const engine = () => shared.locator('body').getAttribute('data-engine')
  const id = await engine()
  const n = logs().length
  const activity = () => logs().slice(n)
  const sent = () =>
    activity()
      .filter((x) => x.kind === 'WS' || x.kind === 'POST')
      .map((x) => [x.actor, x.kind, x.path])
  await state(others, empty)
  await inspect(shared, empty, '없음')
  for (const key of keys) {
    await shared.locator('#' + key + ' .head button').click()
    await observers(shared, 2)
    assert.equal(await shared.locator('#' + key + ' .details').count(), 0)
    await shared.locator('#' + key + ' .head button').click()
    await inspect(shared, empty, '없음')
  }
  await click(shared, '모두 분리')
  await observers(shared, 0)
  assert.equal(await shared.locator('.details').count(), 0)
  await select(a, 'off')
  await a.getByText('화면 구독 0개', { exact: true }).waitFor()
  assert.equal(await a.locator('article').count(), 0)
  const old = await seq(shared)
  assert.deepEqual(activity(), [], 'no new I/O from adding or removing views')
  await vote(b, 'coast').click()
  await until(async () => (await seq(shared)) > old, 'frame acknowledged with zero subscriptions')
  await observers(shared, 0)
  await inspect(
    twin,
    [
      [0, 0],
      [1, 100],
      [0, 0],
    ],
    '없음',
  )
  assert.deepEqual(gallery().Votes, { daon: 'coast' })
  const revision = gallery().Revision
  await shared.evaluate(() => {
    const seen = []
    const observer = new MutationObserver(() => {
      for (const node of document.querySelectorAll('[data-sequence]')) {
        if (!seen.some((row) => row[0] === node.id))
          seen.push([node.id, node.dataset.sequence, node.querySelector('.details p')?.textContent])
      }
      if (seen.length === 3) observer.disconnect()
    })
    observer.observe(document.getElementById('app'), { subtree: true, childList: true, attributes: true })
    globalThis.kkwariFirstFrames = seen
  })
  await click(shared, '모두 연결')
  assert.equal(
    await inspect(
      shared,
      [
        [0, 0],
        [1, 100],
        [0, 0],
      ],
      '없음',
    ),
    revision,
  )
  const first = await shared.evaluate(() => globalThis.kkwariFirstFrames)
  assert.equal(first.length, 3)
  for (const [, v, label] of first) assert.deepEqual([v, label], [String(revision), '총 1명 · 내 선택 없음'])
  for (const renderer of ['vue', 'dom', 'react']) {
    await select(a, renderer)
    await a
      .locator('main[data-renderer=' + renderer + '] article')
      .first()
      .waitFor()
    await a.getByText('총 1명 참여', { exact: true }).waitFor()
    const displayed = await a
      .locator('article')
      .evaluateAll((rows) =>
        rows.map((el) => [
          el.dataset.sku,
          Number(el.innerText.match(/(\d+)표/)[1]),
          el.querySelector('progress')?.value ?? Number(el.innerText.match(/(\d+)%/)?.[1]),
        ]),
      )
    assert.deepEqual(displayed, [
      ['blue', 0, 0],
      ['coast', 1, 100],
      ['sun', 0, 0],
    ])
  }
  assert.equal(await engine(), id)
  assert.deepEqual(sent(), [['daon', 'POST', '/v1/gallery/command']])
  console.error(name, 'first frames', JSON.stringify(first))

  await shared.locator('#react .details button').click()
  await inspect(
    shared,
    [
      [1, 50],
      [1, 50],
      [0, 0],
    ],
    '블루 가든',
  )
  await shared.getByText('제출 시점 2명', { exact: true }).waitFor()
  await vote(c, 'blue').click()
  await state(others, totals)
  await inspect(shared, totals, '블루 가든')
  await inspect(twin, totals, '블루 가든')
  assert.deepEqual(
    sent().map(([actor, kind]) => [actor, kind]),
    [
      ['daon', 'POST'],
      ['seoyun', 'WS'],
      ['seoyeon', 'WS'],
    ],
  )
  assert.deepEqual(gallery().Votes, { daon: 'coast', seoyun: 'blue', seoyeon: 'blue' })
  assert.equal(await shared.locator('#answer').innerText(), '제출 시점 2명')
  assert.ok(await shared.locator('#react .details button').isDisabled())
  assert.equal(await vote(b, 'coast').getAttribute('aria-pressed'), 'true')
  assert.equal(await vote(a, 'blue').getAttribute('aria-pressed'), 'true')
  assert.equal(await vote(c, 'blue').getAttribute('aria-pressed'), 'true')
  assert.equal(await wall.locator('button.select').count(), 0)
  await shot(shared, 'shared-committed')
  await shot(wall, 'wall-committed')
  await twin.locator('#vue .details button').click()
  await inspect(
    shared,
    [
      [1, 33],
      [2, 67],
      [0, 0],
    ],
    '여름의 해안',
  )
  await shared.locator('#dom .details button').click()
  await inspect(
    twin,
    [
      [1, 33],
      [1, 33],
      [1, 33],
    ],
    '오후의 온도',
  )
  await shared.locator('#react .details button').click()
  await state(others, totals)
  assert.equal(sent().length, 6)
  await host.getByLabel('투표 시간').selectOption('5')
  await click(host, '타이머 시작')
  await until(() => gallery().Remaining > 0, 'Go started timer')
  await host.getByText('투표 마감', { exact: true }).waitFor()
  await button(host, '다음 회차 열기').waitFor()
  assert.equal(gallery().Open, false)
  await state(others, totals)
  assert.equal(await wall.locator('.hero strong').textContent(), '블루 가든')
  await until(
    async () => (await shared.locator('.details button:disabled').count()) === 3,
    'no action after close',
  )
  assert.equal(await a.locator('button.select').count(), 0)
  await click(host, '다음 회차 열기')
  await state(others, empty)
  await inspect(shared, empty, '없음')
  assert.equal(await shared.locator('.details button:enabled').count(), 3)
  assert.deepEqual(gallery().Votes, {})
  assert.equal(gallery().Round, 2)
  assert.deepEqual(
    activity().filter((x) => x.kind === 'GET' && x.path.startsWith('/v1/')),
    [],
  )
  assert.equal(sent().length, 8)
  return {
    before: old,
    first,
    finalRound: gallery().Round,
    commands: sent(),
    timerSeconds: 5,
    zeroReaders: true,
    engineReused: (await engine()) === id,
  }
})
