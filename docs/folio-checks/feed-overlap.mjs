import '../../node/env.mjs'
// Run from a built checkout. "--previous" only proves the known failure
// on cc02b46. It must fail on a corrected build.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const { startFolio } = await import(join(process.cwd(), 'server/folio/site.mjs'))
const { launch } = await import(join(process.cwd(), 'scripts/browser.mjs'))
const previous = process.argv[2] === '--previous'
if (process.argv.length !== (previous ? 3 : 2)) throw Error('Expected optional --previous only')
const trace = [],
  errors = []
const gate = Promise.withResolvers()
const dir = mkdtempSync(join(tmpdir(), 'folio-timing-')),
  file = join(dir, 'data.json')
const first = '겨울 전시의 첫 소식',
  second = '다음 전시의 두 번째 소식'
const shots = process.env.KKWARI_SCREENSHOTS
let drop = false,
  lost = 0,
  app,
  browser
try {
  app = await startFolio({
    file,
    trace: (e) => trace.push(e),
    intercept: async ({ actor, action }) => {
      if (actor !== 'seoyun') return
      if (action === 'social.publish') await gate.promise
      if (action === 'social.read' && drop) {
        drop = false
        lost++
        throw Error('withheld the first follow-up GET')
      }
    },
  })
  browser = await launch('chromium')
  const open = async (actor) => {
    const p = await browser.newPage({ viewport: { width: 1320, height: 920 }, locale: 'ko-KR' })
    p.setDefaultTimeout(6500)
    p.on('pageerror', (err) => errors.push(err.message))
    p.on('console', (m) => {
      if (['warning', 'error'].includes(m.type())) errors.push(m.text())
    })
    await p.goto(app.urls[actor] + '/feed')
    await p.locator('main[data-sequence] article').first().waitFor()
    return p
  }
  const [left, right] = await Promise.all(['seoyun', 'daon'].map(open))
  const draft = (p) => p.getByRole('textbox', { name: '게시글 내용' })
  const publish = async (p, value) => {
    await draft(p).fill(value)
    await p.getByRole('button', { name: '게시하기' }).click()
  }
  const visible = (p, value) => p.locator('article .post-copy').filter({ hasText: value }).waitFor()
  const ack = left.waitForResponse((r) => r.url().endsWith('/feed/view/send'))
  await publish(left, first)
  await visible(right, first)
  assert.equal(await draft(left).isEditable(), false)
  await publish(right, second)
  await visible(right, second)
  const target = Number(await right.locator('main').getAttribute('data-sequence'))
  assert.equal(target, 3)
  for (let i = 0; app.hub.current().social < target; i++) {
    assert.ok(i < 500, 'notification timeout')
    await new Promise((r) => setTimeout(r, 5))
  }
  drop = true
  gate.resolve()
  const revision = (await (await ack).json()).revision
  await visible(left, second)
  await left.locator('main[data-sequence="3"][aria-busy=false]').waitFor()
  await left.evaluate(() => document.fonts.ready)
  const typed = await draft(left).inputValue()
  const writes = trace.filter((e) => e.type === 'http' && e.action === 'social.publish')
  const phases = trace
    .filter((e) => e.type === 'rust' && e.actor === 'seoyun' && e.module === 'social')
    .map(({ phase, sequence, revision, code }) => ({ phase, sequence, revision, code }))
  const completed = phases.find((e) => e.phase === 'socialReady' && e.sequence === 2).revision
  const acknowledged = Number(revision.split('.').at(-1))
  const status = phases.find((e) => e.revision === acknowledged).code ?? 'OK'
  const db = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual(
    writes.map((e) => e.status),
    [200, 200],
  )
  assert.equal(db.Posts.length, 5)
  for (const v of [first, second]) {
    assert.equal(db.Posts.filter((p) => p.Body === v).length, 1)
    assert.equal(await left.locator('article .post-copy').filter({ hasText: v }).count(), 1)
  }
  assert.deepEqual(errors, [])
  assert.equal(lost, 1)
  assert.equal(typed, previous ? first : '')
  assert.equal(acknowledged === completed, !previous)
  assert.equal(status, previous ? 'TRANSPORT' : 'OK')
  if (shots)
    await left.screenshot({ path: join(shots, 'feed-receipt-' + (previous ? 'before' : 'after') + '.png') })
  console.log(
    JSON.stringify(
      {
        previous,
        browser: browser.version(),
        writes: writes.map((e) => e.status),
        lost,
        phases,
        completed,
        acknowledged,
        status,
        typed,
        expectedInput: '',
        visibleArticles: await left.locator('article').count(),
        corrected: !typed && acknowledged === completed,
      },
      null,
      2,
    ),
  )
} finally {
  gate.resolve()
  await browser?.close()
  await app?.close()
  rmSync(dir, { recursive: true, force: true })
}
