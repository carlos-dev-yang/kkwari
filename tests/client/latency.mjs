// Time the whole local trip with one monotonic clock. No controller hooks,
// event injection or browser/Node clock subtraction. Browser automation
// delivery is part of this observation, as is the Go commit.
import assert from 'node:assert/strict'
import { distribution, round } from '../../scripts/stats.mjs'
import { suite, click } from './support.mjs'

const identities = ['sender', 'socket', 'stream']
const choices = ['blue', 'coast', 'sun']
const cycles = 12
const size = 6

async function observe(page, sender, sample) {
  await page.exposeFunction('reportDisplay', sample)
  await page.evaluate((sender) => {
    const ids = ['react', 'vue', 'dom']
    const panels = ids.map((id) => document.getElementById(id))
    let last = 1
    const watch = new MutationObserver(() => {
      if (document.querySelector('#equal').dataset.match !== 'true') return
      const revision = Number(panels[0].dataset.sequence)
      if (!revision || revision === last) return
      if (
        !panels.every(
          (p) => Number(p.dataset.sequence) === revision && p.getAttribute('aria-busy') === 'false',
        )
      )
        return
      if (sender && document.getElementById('answer').textContent !== '제출 시점 1명') return
      last = revision
      const values = panels.map((p) => [
        p.querySelector('.details b')?.textContent,
        p.querySelector('.details progress')?.value,
        p.querySelector('.details button')?.getAttribute('aria-pressed'),
      ])
      globalThis.reportDisplay({ revision, values })
    })
    watch.observe(document.getElementById('app'), {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true,
    })
  }, sender)
}

const engines = (pages) =>
  Promise.all(
    pages.map((p) =>
      p.evaluate(() => [
        document.body.dataset.engine,
        performance.timeOrigin,
        performance.getEntriesByName('kkwari.instance.gallery').length,
      ]),
    ),
  )
const summaries = (rows) =>
  Object.fromEntries(
    ['ws', 'sse'].map((via) => [
      via,
      Object.fromEntries(
        identities.map((receiver) => [
          receiver,
          distribution(rows.filter((r) => r.via === via).map((r) => r[receiver])),
        ]),
      ),
    ]),
  )

await suite(async ({ create, logs, gallery }) => {
  const pages = await Promise.all([
    create('seoyun', 'shared'),
    create('daon', 'shared'),
    create('seoyeon', 'shared?transport=sse'),
  ])
  const [p] = pages
  const entries = await engines(pages)
  const failures = []
  const rows = []
  let active, begin, done
  await Promise.all(
    pages.map((page, i) =>
      observe(page, i === 0, ({ revision, values }) => {
        const elapsed = round(performance.now() - begin)
        const receiver = identities[i]
        try {
          assert.ok(active, receiver + ' unexpected display')
          assert.equal(revision, active.revision, receiver)
          assert.equal(active[receiver], undefined)
          const vote = (revision - 2) % 3
          assert.deepEqual(
            values,
            choices.map((_, k) => [
              k === vote ? '1표' : '0표',
              k === vote ? 100 : 0,
              String(i === 0 && k === vote),
            ]),
            receiver + ' revision ' + revision,
          )
          active[receiver] = elapsed
          if (identities.every((key) => Object.hasOwn(active, key))) done.resolve()
        } catch (e) {
          failures.push(e)
          done?.reject(e)
        }
      }),
    ),
  )
  const offset = logs().length
  let via = 'ws'
  for (let cycle = 0; cycle < cycles; cycle++) {
    for (let n = 0; n < size; n++) {
      active = { revision: rows.length + 2, via }
      done = Promise.withResolvers()
      const timer = setTimeout(
        () => done.reject(Error('Missing UI observation ' + JSON.stringify(active))),
        6000,
      )
      const id = ['react', 'vue', 'dom'][n % 3]
      try {
        begin = performance.now()
        await Promise.all([
          done.promise,
          p.evaluate((id) => {
            const b = document.querySelector('#' + id + ' .details button')
            if (!b || b.disabled) throw Error('Missing vote action ' + id)
            b.click()
          }, id),
        ])
      } finally {
        clearTimeout(timer)
      }
      rows.push(active)
      active = undefined
    }
    await click(p, '모두 분리')
    await p.getByText('구독 0개', { exact: true }).waitFor()
    via = via === 'ws' ? 'sse' : 'ws'
    await p.getByLabel('전송 방식').selectOption(via)
    await p.locator('body[data-transport=' + via + '] #via:enabled').waitFor()
    await p.getByText('구독 0개', { exact: true }).waitFor()
    await click(p, '모두 연결')
    await p.locator('#equal[data-match=true]').waitFor()
    await p.getByText('구독 3개', { exact: true }).waitFor()
    assert.deepEqual(
      await p.locator('[data-sequence]').evaluateAll((nodes) => nodes.map((e) => Number(e.dataset.sequence))),
      Array(3).fill(rows.length + 1),
    )
    await p.locator('#dom .details button[aria-pressed=true]').waitFor()
  }
  assert.deepEqual(await engines(pages), entries)
  const db = gallery()
  assert.equal(db.Revision, 1 + cycles * size)
  assert.deepEqual(db.Votes, { seoyun: 'sun' })
  assert.deepEqual(
    db.Receipts.map((r) => [r.Actor, r.Packet.revision, r.Packet.choice]),
    rows.map(({ revision }, i) => ['seoyun', revision, choices[i % 3]]),
  )
  const requests = logs().slice(offset)
  const expected = []
  for (let i = 0; i < cycles; i++) {
    for (let n = 0; n < size; n++)
      expected.push(i % 2 === 0 ? 'WS /v1/gallery/socket' : 'POST /v1/gallery/command')
    expected.push('GET /v1/session', i % 2 === 0 ? 'GET /v1/gallery/stream' : 'GET /v1/gallery/socket')
  }
  assert.deepEqual(
    requests.map((r) => [r.actor, r.kind + ' ' + r.path]),
    expected.map((row) => ['seoyun', row]),
  )
  assert.deepEqual(failures, [])
  return {
    source:
      'Node monotonic clock, button dispatch request to all three DOM commits per tab, includes Playwright',
    cycles,
    receipts: db.Receipts.length,
    requests: requests.length,
    restarts: 0,
    latencyMs: summaries(rows),
    rows,
  }
})
