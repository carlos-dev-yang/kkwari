// Concurrent producers use only rendered buttons. The recorders watch the DOM
// independently of controller callbacks. Ignore repeats, never a regression.
import assert from 'node:assert/strict'
import { suite, click, until, shot } from './support.mjs'

const times = 16
const final = 1 + 6 * times
const record = (p, selector) =>
  p.evaluate((selector) => {
    const node = document.querySelector(selector)
    const versions = []
    const collect = (records) => {
      for (const row of records) versions.push(Number(row.oldValue))
    }
    const watch = new MutationObserver(collect)
    watch.observe(node, { attributeFilter: ['data-sequence'], attributeOldValue: true })
    globalThis.readVersions = () => {
      collect(watch.takeRecords())
      watch.disconnect()
      return [...versions, Number(node.dataset.sequence)]
    }
  }, selector)

const drive = (p, order) =>
  p.evaluate(async (ids) => {
    for (const id of ids) {
      const panel = document.getElementById(id)
      const btn = panel.querySelector('.details button')
      if (btn.disabled) throw Error('missing offer before ' + id)
      await new Promise((resolve, reject) => {
        const watch = new MutationObserver(() => {
          if (
            panel.querySelector('button[aria-pressed=true]') &&
            panel.getAttribute('aria-busy') === 'false' &&
            document.querySelector('#equal').dataset.match === 'true' &&
            document.querySelector('#answer').textContent.startsWith('제출 시점')
          ) {
            clearTimeout(timer)
            watch.disconnect()
            resolve()
          }
        })
        const timer = setTimeout(() => {
          watch.disconnect()
          reject(
            Error(
              'no receipt for ' +
                id +
                ' ' +
                panel.innerText +
                ' ' +
                document.querySelector('#answer').textContent,
            ),
          )
        }, 6000)
        watch.observe(document.getElementById('app'), { attributes: true, childList: true, subtree: true })
        btn.click()
      })
    }
  }, Array(times).fill(order).flat())

await suite(async ({ create, logs, gallery }) => {
  const [socket, stream, dormant, host, wall] = await Promise.all([
    create('seoyun', 'shared'),
    create('daon', 'shared?transport=sse'),
    create('seoyeon', 'shared'),
    create('curator', 'host'),
    create('wall', 'wall'),
  ])
  const pages = [socket, stream, host, wall]
  const views = ['#react', '#dom', '#stage', '#stage']
  await click(dormant, '모두 분리')
  await dormant.getByText('구독 0개', { exact: true }).waitFor()
  await Promise.all(pages.map((p, i) => record(p, views[i])))
  const offset = logs().length
  assert.equal(gallery().Revision, 1)
  const begin = performance.now()
  await Promise.all([drive(socket, ['react', 'vue', 'dom']), drive(stream, ['dom', 'react', 'vue'])])
  await until(
    async () => Number(await dormant.locator('#wire').getAttribute('data-version')) === final,
    'latest with zero subscribers',
  )
  await dormant.getByText('구독 0개', { exact: true }).waitFor()
  await Promise.all(pages.map((p, i) => p.locator(views[i] + '[data-sequence="' + final + '"]').waitFor()))
  const ms = Math.round(performance.now() - begin)
  const shown = []
  for (const p of pages) {
    const series = await p.evaluate(() => globalThis.readVersions())
    assert.equal(series[0], 1)
    assert.equal(series.at(-1), final)
    assert.deepEqual(
      series,
      series.toSorted((a, b) => a - b),
    )
    shown.push(new Set(series).size)
  }
  const db = gallery()
  assert.equal(db.Revision, final)
  assert.deepEqual(db.Votes, { seoyun: 'sun', daon: 'coast' })
  assert.equal(db.Receipts.length, final - 1)
  assert.deepEqual(
    db.Receipts.map((r) => r.Packet.revision),
    Array.from({ length: final - 1 }, (_, i) => 2 + i),
  )
  for (const [actor, order] of [
    ['seoyun', ['blue', 'coast', 'sun']],
    ['daon', ['sun', 'blue', 'coast']],
  ]) {
    const receipts = db.Receipts.filter((r) => r.Actor === actor)
    assert.deepEqual(
      receipts.map((r) => r.Packet.choice),
      Array(times).fill(order).flat(),
    )
    assert.equal(new Set(receipts.map((r) => r.Packet.reference)).size, times * 3)
  }
  await click(dormant, '모두 연결')
  for (const p of [socket, stream, dormant]) {
    await p.locator('#equal[data-match=true]').waitFor()
    assert.deepEqual(
      await p.locator('[data-sequence]').evaluateAll((rows) => rows.map((r) => Number(r.dataset.sequence))),
      [final, final, final],
    )
    assert.deepEqual(await p.locator('.details b').allTextContents(), ['0표', '1표', '1표'])
    assert.deepEqual(
      await p.locator('.details progress').evaluateAll((rows) => rows.map((r) => r.value)),
      [0, 50, 50],
    )
  }
  for (const p of [host, wall]) {
    assert.deepEqual(await p.locator('article .line span').allTextContents(), ['0표', '1표', '1표'])
    assert.deepEqual(
      await p.locator('article progress').evaluateAll((rows) => rows.map((r) => r.value)),
      [0, 50, 50],
    )
  }
  const rows = logs().slice(offset)
  const ws = rows.filter((r) => r.actor === 'seoyun' && r.kind === 'WS').length
  const rest = rows.filter(
    (r) => r.actor === 'daon' && r.kind === 'POST' && r.path === '/v1/gallery/command',
  ).length
  assert.deepEqual([ws, rest, rows.length], [3 * times, 3 * times, 6 * times])
  await shot(dormant, 'burst-detached-return')
  return { ms, ws, rest, receipts: db.Receipts.length, shown, final, readers: 5, reversed: 0, addedReads: 0 }
})
