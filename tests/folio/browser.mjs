// Real origins, new processes and an empty store per browser. Read the
// database and HTTP trace only as independent witnesses after UI actions.
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launch } from '../../scripts/browser.mjs'
import { startFolio } from '../../server/folio/site.mjs'
import { observeReview } from './review-audit.mjs'
import { frameAudit } from './frame-audit.mjs'
import { buildGo } from '../../server/folio/go.mjs'

const bin = buildGo()
const results = []
const axe = readFileSync('node_modules/axe-core/axe.min.js', 'utf8')
const shots = process.env.KKWARI_SCREENSHOTS
if (shots) mkdirSync(shots, { recursive: true })
const button = (p, name) => p.getByRole('button', { name, exact: true })
const click = (p, name) => button(p, name).click()
const text = (p, s) => p.getByText(s, { exact: true }).filter({ visible: true }).first().waitFor()
const message = (p, name) => p.getByRole('textbox', { name, exact: true })
const metric = (p, k, v) => p.locator('[data-metric="' + k + '"][data-value="' + v + '"]').waitFor()
const amount = (p, v) =>
  p
    .locator('[data-total="' + v + '"]:visible')
    .first()
    .waitFor()
const ready = (p) => p.locator('main[data-revision]:not([data-revision=""])[aria-busy=false]').waitFor()
const dialog = (p, name) => p.getByRole('dialog', { name, exact: true })
const viewport = { width: 1536, height: 1024 }
const bodies = {
  shop: '프린트 스토어',
  live: '라이브 리포트',
  feed: '피드',
}
const nextPaint = (p) =>
  p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
for (const name of (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')) {
  const browser = await launch(name)
  const context = await browser.newContext({ viewport })
  const target = name === 'webkit' ? 'wasm' : 'native'
  const dir = mkdtempSync(join(tmpdir(), 'folio-e2e-'))
  const file = join(dir, 'store.json')
  const trace = [],
    problems = [],
    audits = [],
    layouts = [],
    verified = [],
    calls = [],
    lost = new Set()
  let overlap
  const auditFrames = frameAudit()
  const app = await startFolio({
    bin,
    file,
    target,
    trace: (e) => trace.push(e),
    intercept: (packet) => {
      if (lost.delete(packet.action)) throw Error('response dropped after commit')
      auditFrames.response(packet)
      return overlap?.(packet)
    },
  })
  const db = () => JSON.parse(readFileSync(file, 'utf8'))
  const effects = (action) => trace.filter((e) => e.type === 'http' && e.action === action)
  const check = (step) => {
    verified.push(step)
    console.error(name, step)
  }
  const watch = (p) => {
    p.setDefaultTimeout(6500)
    p.on('pageerror', (e) => problems.push(['exception', e.message]))
    p.on('console', (m) => {
      if (['warning', 'error'].includes(m.type())) problems.push([m.type(), m.text().slice(0, 200)])
    })
    p.on('response', (res) => {
      if (res.status() >= 400) problems.push([res.status(), res.url()])
    })
    p.on('websocket', (socket) => {
      const { origin, pathname } = new URL(socket.url())
      if (
        !Object.values(app.urls).includes(origin.replace('ws:', 'http:')) ||
        !/^\/(shop|live|feed)\/view\/events$/.test(pathname)
      )
        problems.push(['unexpected subscription', socket.url()])
      socket.on('framesent', () => problems.push(['command on view-only socket']))
      calls.push([origin, pathname])
    })
    p.on('request', (req) => {
      const { origin, pathname } = new URL(req.url())
      if (!Object.values(app.urls).includes(origin) || /^\/v1\//.test(pathname))
        problems.push(['unexpected request', req.url()])
      if (pathname.includes('/view/')) {
        const body = req.postDataJSON()
        assert.doesNotMatch(
          JSON.stringify(body),
          /nextReference|cartRevision|dueKrw|Bearer |grants|account|actor/,
        )
        calls.push([origin, pathname, body.action])
      }
    })
  }
  async function open(key, actor = 'seoyun') {
    const p = await context.newPage()
    watch(p)
    await p.goto(app.urls[actor] + '/' + key)
    await ready(p)
    assert.equal(await p.title(), bodies[key] + ' · Folio')
    assert.equal(await p.locator('h1').innerText(), bodies[key])
    assert.equal(await p.locator('nav [aria-current=page]').getAttribute('href'), '/' + key)
    assert.equal(
      await p
        .locator('vite-error-overlay,nextjs-portal,#webpack-dev-server-client-overlay,[role=alert]')
        .count(),
      0,
    )
    await p.evaluate(axe)
    await auditFrames.attach(p, key, actor)
    return p
  }
  async function audit(p, key) {
    const result = await p.evaluate(async () => {
      const report = await window.axe.run(document)
      return {
        violations: report.violations.map((v) => [v.id, v.nodes[0].target, v.nodes[0].failureSummary]),
        incomplete: report.incomplete.map((v) => v.id),
        passes: report.passes.length,
      }
    })
    if (result.violations.length) problems.push([key, result.violations])
    audits.push({ key, ...result })
  }
  async function shot(p, key, width = 1536, height = width === 1536 ? 1024 : width === 1360 ? 900 : 844) {
    await p.setViewportSize({ width, height })
    await p.evaluate(async () => {
      await document.fonts.ready
      await Promise.all(Array.from(document.images, (img) => img.decode()))
      window.scrollTo(0, 0)
    })
    await p.mouse.move(1, 1)
    await nextPaint(p)
    const bad = await p.evaluate(() => {
      const result = []
      const root = document.documentElement
      if (root.scrollWidth > innerWidth + 1) result.push(['document', root.scrollWidth, innerWidth])
      for (const el of document.querySelectorAll(
        'button,dd,td,th,.amount,.metrics strong,dialog,.panel,.profile,.post-copy,.comment p,.compose,.nav,h1,h2',
      )) {
        const r = el.getBoundingClientRect()
        if (!r.width || !r.height) continue
        if (el.scrollWidth > el.clientWidth + 1 || r.left < -1 || r.right > innerWidth + 1)
          result.push([
            el.className || el.tagName,
            el.textContent.slice(0, 26),
            el.scrollWidth,
            el.clientWidth,
          ])
      }
      return result
    })
    if (bad.length) problems.push([key, width, bad.slice(0, 5)])
    layouts.push([key, width, height])
    if (shots && name === 'chromium') await p.screenshot({ path: join(shots, key + '-' + width + '.png') })
  }
  async function sizes(p, key) {
    for (const width of [1536, 1360, 768, 390, 320]) await shot(p, key, width)
    await p.setViewportSize(viewport)
    await nextPaint(p)
  }
  try {
    const [shop, peer, live, feed, other] = await Promise.all([
      open('shop'),
      open('shop'),
      open('live', 'seoyeon'),
      open('feed'),
      open('feed', 'daon'),
    ])
    assert.equal(calls.filter(([, path]) => path.endsWith('view/events')).length, 5)
    await metric(live, 'orderCount', 0)
    await metric(live, 'actionCount', 0)
    await audit(shop, 'shop empty')
    await audit(feed, 'feed')
    await sizes(feed, 'feed')
    await shot(shop, 'empty')
    await shot(live, 'first')
    assert.ok(await button(shop, '주문하기').isDisabled())
    await click(shop, '포토 프린트')
    assert.equal(await shop.locator('.gallery li').count(), 2)
    await click(shop, '작품 검색')
    await shop.getByRole('searchbox').fill('없음')
    await text(shop, '검색 결과가 없습니다.')
    await shop.getByRole('searchbox').press('Escape')
    await click(shop, '전체')
    await shop.getByRole('combobox').selectOption({ label: '낮은 가격순' })
    assert.equal(await shop.locator('.gallery li').first().getAttribute('data-sku'), 'sun')
    await shop.getByRole('combobox').selectOption({ label: '추천순' })
    await click(shop, '블루 가든 28,000원 상세 보기')
    await text(dialog(shop, '블루 가든'), '아트 프린트 · 남은 수량 84장')
    await shot(shop, 'detail', 390)
    await click(dialog(shop, '블루 가든'), '장바구니에 담기')
    await click(shop, '장바구니 1 · 31,000원')
    await amount(dialog(shop, '담은 작품'), 31000)
    await click(dialog(shop, '담은 작품'), '블루 가든 한 장 더하기')
    await amount(dialog(shop, '담은 작품'), 56000)
    await shot(shop, 'cart', 390)
    await click(dialog(shop, '담은 작품'), '블루 가든 한 장 빼기')
    await amount(dialog(shop, '담은 작품'), 31000)
    await click(dialog(shop, '담은 작품'), '닫기')
    await shop.setViewportSize(viewport)
    await click(shop, '오후의 온도 담기')
    await amount(shop, 52000)
    await amount(peer, 52000)
    await text(shop, '무료')
    await sizes(shop, 'shop')
    await audit(shop, 'shop with cart')
    check('catalogue → mobile cart → sibling tab')
    await click(shop, '주문하기')
    await dialog(shop, '주문 확인').waitFor()
    await audit(shop, 'checkout')
    await shot(shop, 'review')
    await click(peer, '오후의 온도 삭제')
    await dialog(shop, '주문 확인').waitFor({ state: 'detached' })
    await amount(shop, 31000)
    await text(shop, '장바구니가 갱신되어 주문 확인을 닫았습니다. 변경된 내용을 확인해 주세요.')
    assert.equal(effects('market.order').length, 0)
    await click(shop, '오후의 온도 담기')
    await amount(shop, 52000)
    await click(shop, '주문하기')
    const reviewChanges = await observeReview(shop)
    await click(shop, '수량 수정')
    await dialog(shop, '주문 확인').waitFor({ state: 'detached' })
    assert.equal(await shop.locator('.review-change').count(), 0)
    await click(shop, '주문하기')
    await click(shop, '주문 확정')
    const history = dialog(shop, '내 주문')
    await text(history, '주문 접수')
    const unintendedAlerts = await reviewChanges()
    assert.deepEqual(unintendedAlerts, [], 'false external change in a DOM commit')
    await text(history, '52,000원')
    await amount(peer, 0)
    await metric(live, 'orderCount', 1)
    await metric(live, 'revenueKrw', 52000)
    assert.deepEqual(await live.locator('tr[data-sku=blue] td').allInnerTexts(), ['1', '28,000원', '83'])
    assert.equal(db().Orders.length, 1)
    assert.equal(db().Available.sun, 71)
    assert.equal(effects('market.order').length, 1)
    await shot(shop, 'ordered')
    check('invalidated review → one confirmed order → stock and ledger')

    const body = '푸른 잎 <em>새 작품</em> 🌿',
      draft = '입력 중인데 갱신이 도착해요'
    const input = message(other, '게시글 내용')
    await input.fill(draft)
    const original = await input.elementHandle()
    await input.evaluate((el) => el.setSelectionRange(3, 6))
    await message(feed, '게시글 내용').fill(body)
    await click(feed, '작품 첨부')
    await click(dialog(feed, '작품 첨부'), '블루 가든 28,000원')
    await click(feed, '게시하기')
    const entry = (p) => p.locator('article').filter({ hasText: body })
    await entry(other).waitFor()
    assert.equal(await entry(other).getByRole('button', { name: '글 삭제' }).count(), 0)
    assert.equal(await entry(other).locator('.post-copy em').count(), 0)
    assert.equal(await original.inputValue(), draft)
    assert.deepEqual(
      await original.evaluate((el) => [el === document.activeElement, el.selectionStart, el.selectionEnd]),
      [true, 3, 6],
    )
    await click(entry(other), '좋아요 0')
    await button(entry(feed), '좋아요 1').waitFor()
    assert.equal(await button(entry(feed), '좋아요 1').getAttribute('aria-pressed'), 'false')
    assert.equal(await button(entry(other), '좋아요 1').getAttribute('aria-pressed'), 'true')
    await click(entry(other), '댓글 0')
    const reply = message(entry(other), '댓글 내용')
    await reply.fill('좋아요! 🙌')
    lost.add('social.comment')
    lost.add('social.status')
    await click(entry(other), '등록')
    await button(other, '다시 확인').waitFor()
    assert.equal(await reply.inputValue(), '좋아요! 🙌')
    assert.equal(await reply.isEditable(), false)
    await click(other, '다시 확인')
    await entry(other).locator('input:placeholder-shown').waitFor()
    assert.equal(effects('social.comment').length, 1)
    await click(entry(feed), '댓글 1')
    await text(entry(feed), '좋아요! 🙌')
    assert.equal(await original.inputValue(), draft)
    await click(other, '인기순')
    await other.locator('.feed-head [aria-pressed=true]').filter({ hasText: '인기순' }).waitFor()
    assert.ok((await other.locator('article').first().textContent()).includes(body))
    assert.equal(await original.inputValue(), draft)
    await shot(feed, 'conversation')
    await metric(live, 'actionCount', 3)
    assert.ok(!JSON.stringify(trace).includes('새 작품'))
    await other.getByRole('button', { name: '이다온 계정 메뉴' }).click()
    assert.equal(
      await other.getByRole('link', { name: '한서윤' }).getAttribute('href'),
      app.urls.seoyun + '/feed',
    )
    await other.keyboard.press('Escape')
    await auditFrames.detach(other)
    await entry(other).getByRole('link', { name: '블루 가든 28,000원' }).click()
    await dialog(other, '블루 가든').waitFor()
    await auditFrames.attach(other, 'shop', 'daon')
    await text(dialog(other, '블루 가든'), '아트 프린트 · 남은 수량 83장')
    await click(dialog(other, '블루 가든'), '닫기')
    await amount(other, 0)
    await click(other, '내 주문')
    await text(other, '아직 주문한 작품이 없습니다.')
    await click(dialog(other, '내 주문'), '닫기')
    check('post → account boundary → reaction and reply → product')
    await click(live, '5분')
    await text(live, '5초 단위')
    await click(live, '15분')
    await text(live, '15초 단위')
    await click(live, '1분')
    await text(live, '1초 단위')
    await click(live, '일시정지')
    await button(live, '실시간 재개').waitFor()
    const frozen = await live.locator('main').getAttribute('data-revision')
    const reads = effects('pulse.tick').length
    await click(shop, '주문 취소')
    await click(shop, '취소 확정')
    await text(history, '취소 완료')
    await click(history, '닫기')
    await click(entry(feed), '글 삭제')
    await click(feed, '삭제 확정')
    await entry(feed).waitFor({ state: 'detached' })
    await metric(live, 'orderCount', 1)
    assert.equal(db().Available.sun, 72)
    await click(live, '주문 금액 ₩52,000')
    const graph = live.getByRole('slider')
    await graph.press('Home')
    assert.equal(await graph.getAttribute('aria-valuenow'), '0')
    await graph.press('ArrowRight')
    assert.equal(await graph.getAttribute('aria-valuenow'), '1')
    await graph.press('End')
    assert.equal(await graph.getAttribute('aria-valuenow'), '59')
    await shot(live, 'paused')
    await audit(live, 'live paused')
    assert.equal(await live.locator('main').getAttribute('data-revision'), frozen)
    assert.equal(effects('pulse.tick').length, reads)
    await click(live, '실시간 재개')
    await metric(live, 'orderCount', 0)
    await metric(live, 'revenueKrw', 0)
    await metric(live, 'actionCount', 4)
    await live.locator('[data-metric=requestCount]').click()
    await sizes(live, 'live')
    await audit(live, 'live')
    await live.getByRole('slider').hover({ position: { x: 281, y: 112 } })
    await live.locator('.graph .tooltip').waitFor()
    if (shots && name === 'chromium') await live.screenshot({ path: join(shots, 'hover-1536.png') })
    check('pause → independent changes → resume → sixty buckets and hover')
    await click(shop, '컨트롤러 기록')
    const inspector = shop.locator('.inspect')
    await inspector.waitFor()
    const vue = () => inspector.getAttribute('data-revision')
    const react = () => shop.locator('main').getAttribute('data-revision')
    const version = await vue()
    assert.equal(version, await react())
    await click(shop, 'Vue 표')
    const vuePanel = shop.locator('.facts-view table[data-revision]')
    await vuePanel.waitFor()
    await click(peer, '순환 담기')
    await text(vuePanel, '29,000원')
    assert.equal(await vuePanel.getAttribute('data-revision'), await react())
    await click(shop, '전달 기록')
    await inspector
      .locator('pre')
      .filter({ hasText: /"totalKrw": 29000/ })
      .waitFor({ state: 'attached' })
    assert.notEqual(version, await vue())
    assert.equal(await vue(), await react())
    await shot(shop, 'inspector', 390)
    await click(dialog(shop, '컨트롤러 기록'), '닫기')
    await shop.setViewportSize(viewport)
    await amount(shop, 29000)
    assert.ok(await button(shop, '순환 담기').isDisabled())
    await click(shop, '비우기')
    const clear = dialog(shop, '장바구니를 비울까요?')
    await text(clear, '담아 둔 작품 1장을 모두 뺍니다.')
    await click(peer, '오후의 온도 담기')
    await amount(shop, 50000)
    assert.equal(await clear.count(), 0, 'stale confirmation must not be retargeted to new items')
    assert.equal(effects('market.clear').length, 0)
    await text(shop, '장바구니가 갱신되어 비우기를 중단했습니다. 변경된 내용을 확인해 주세요.')
    await click(shop, '비우기')
    await text(clear, '담아 둔 작품 2장을 모두 뺍니다.')
    await click(shop, '모두 비우기')
    await amount(peer, 0)
    assert.equal(effects('market.clear').length, 1)
    check('changed basket revokes a bulk clear confirmation before any DELETE')
    check('Vue and React read same version from one stream')
    // Keep the chooser accessible while *both* acknowledgements are lost.
    await click(shop, '여름의 해안 담기')
    await amount(shop, 35000)
    await click(shop, '주문하기')
    lost.add('market.order')
    lost.add('market.status')
    await click(shop, '주문 확정')
    await button(shop, '다시 확인').waitFor()
    assert.equal(await shop.locator('dialog:visible').count(), 0)
    assert.equal(await button(shop, '주문하기').isEnabled(), false)
    await shot(shop, 'receipt')
    await click(shop, '다시 확인')
    await text(history, '35,000원')
    await click(history, '닫기')
    await amount(shop, 0)
    assert.equal(db().Orders.length, 2)
    assert.equal(effects('market.order').length, 2)
    assert.equal(effects('market.status').length, 2)
    await auditFrames.detach(shop)
    await shop.reload()
    await ready(shop)
    await shop.evaluate(axe)
    await auditFrames.attach(shop, 'shop')
    await click(shop, '내 주문')
    await text(shop, '35,000원')
    await text(shop, '취소 완료')
    check('two losses → status only → persisted rows after reload')
    const longReply = '🙂'.repeat(241)
    await message(feed, '게시글 내용').fill(longReply)
    await text(feed, '241/240')
    assert.equal(await button(feed, '게시하기').isDisabled(), true)
    await message(feed, '게시글 내용').fill('🙂'.repeat(240))
    lost.add('social.publish')
    lost.add('social.status')
    await click(feed, '게시하기')
    await button(feed, '다시 확인').waitFor()
    await click(feed, '다시 확인')
    await text(feed, '🙂'.repeat(240))
    await feed.locator('textarea:placeholder-shown').waitFor()
    assert.equal(effects('social.publish').length, 2)
    check('Unicode lengths and draft cleanup after status confirmation')
    await click(history, '닫기')
    await click(live, '일시정지')
    await button(live, '실시간 재개').waitFor()
    await ready(live)
    const before = () => [calls.length, trace.filter((e) => e.type === 'http').length]
    const initial = before()
    for (const [p, key, sizes] of [
      [shop, 'shop', { products: 6, orders: 2 }],
      [feed, 'feed', { posts: 4, comments: 0, works: 6 }],
      [live, 'live', { points: 60, sales: 6, recent: 5 }],
    ]) {
      const version = await p.locator('main').getAttribute('data-revision')
      await click(p, '컨트롤러 기록')
      const panel = dialog(p, '컨트롤러 기록')
      const raw = JSON.parse(await panel.locator('.inspect pre').textContent())
      const expected = Object.entries(sizes).map(([group, count]) => {
        assert.equal(raw[group].length, count, group)
        return [
          group,
          raw[group].map((item) =>
            Object.fromEntries(
              Object.entries(item).map(([field, value]) => {
                if (['placedAt', 'postedAt', 'at'].includes(field))
                  return [field, new Date(value * 1000).toISOString().slice(0, 19).replace('T', ' ') + ' UTC']
                if (typeof value === 'number')
                  return [field, value.toLocaleString('ko-KR') + (field.endsWith('Krw') ? '원' : '')]
                return [field, String(value)]
              }),
            ),
          ),
        ]
      })
      for (const [mode, tag] of [
        ['React 목록', 'dl'],
        ['Vue 표', 'table'],
      ]) {
        await click(panel, mode)
        const facts = panel.locator('.facts-view')
        await facts.locator(tag).first().waitFor()
        assert.equal(await facts.locator('[data-revision]').getAttribute('data-revision'), version)
        for (const summary of await facts.locator('summary').all()) await summary.click()
        await facts.locator('[data-item]').first().waitFor()
        for (const [group, count] of Object.entries(sizes)) {
          if (count)
            await facts
              .locator('[data-list="' + group + '"] [data-item]')
              .nth(count - 1)
              .waitFor()
        }
        const rows = await facts
          .locator('[data-list]')
          .evaluateAll((lists) =>
            lists.map((list) => [
              list.dataset.list,
              Array.from(list.querySelectorAll('[data-item]'), (item) =>
                Object.fromEntries(
                  Array.from(item.querySelectorAll('[data-cell]'), (c) => [c.dataset.cell, c.innerText]),
                ),
              ),
            ]),
          )
        assert.deepEqual(rows, expected)
        assert.doesNotMatch(await facts.innerText(), /NaN|undefined|\[object Object\]|Invalid Date/)
        await panel.evaluate((el) => {
          el.scrollTop = 0
        })
        if (key === 'shop') {
          await shot(p, 'facts-' + tag)
          await audit(p, 'shop ' + mode)
        }
        await shot(p, key + '-' + tag, key === 'feed' ? 320 : 390)
        await p.setViewportSize(viewport)
      }
      assert.equal(await p.locator('main').getAttribute('data-revision'), version)
      await click(panel, '닫기')
    }
    assert.deepEqual(before(), initial, 'switching renderers must not perform I/O')
    check('React list ↔ Vue table → eight groups match one snapshot without a new session or REST call')
    // Hold the first real POST reply, publish a second article from a peer
    // and drop only the automatic GET that follows the first writer's receipt.
    // A failed refresh must never leave a confirmed draft ready for repost.
    const secondWriter = await open('feed', 'seoyeon')
    const release = Promise.withResolvers()
    const firstPost = '겨울 전시의 첫 소식'
    const secondPost = '다음 전시의 두 번째 소식'
    let waitingForPost = true,
      dropRead = false
    overlap = async ({ actor, action }) => {
      if (actor !== 'seoyun') return
      if (action === 'social.publish' && waitingForPost) {
        waitingForPost = false
        await release.promise
      } else if (action === 'social.read' && dropRead) {
        dropRead = false
        throw Error('only the automatic GET was lost')
      }
    }
    const acknowledgement = feed.waitForResponse((r) => r.url().endsWith('/feed/view/send'))
    const beforePosts = effects('social.publish').length
    try {
      await message(feed, '게시글 내용').fill(firstPost)
      await click(feed, '게시하기')
      await text(secondWriter, firstPost)
      assert.equal(await message(feed, '게시글 내용').isEditable(), false)
      await message(secondWriter, '게시글 내용').fill(secondPost)
      await click(secondWriter, '게시하기')
      await text(secondWriter.locator('article').first(), secondPost)
      const seq = Number(await secondWriter.locator('main').getAttribute('data-sequence'))
      assert.equal(seq, effects('social.publish').at(-1).sequence)
      const until = performance.now() + 3000
      while (app.hub.current().social < seq) {
        assert.ok(performance.now() < until, 'newer Go notification was not delivered')
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
      dropRead = true
    } finally {
      release.resolve()
    }
    const response = await acknowledgement
    const ack = await response.json()
    const committed = trace.find(
      (r) =>
        r.type === 'rust' &&
        r.actor === 'seoyun' &&
        r.module === 'social' &&
        r.phase === 'socialReady' &&
        r.sequence === effects('social.publish')[beforePosts].sequence,
    )
    assert.equal(
      Number(ack.revision.split('.').at(-1)),
      committed.revision,
      'acknowledged the following read',
    )
    await text(feed, secondPost)
    await ready(feed)
    overlap = undefined
    assert.equal(waitingForPost || dropRead, false)
    assert.equal(
      await message(feed, '게시글 내용').inputValue(),
      '',
      'a stored article was left ready to resubmit',
    )
    assert.equal(await feed.locator('[role=alert]').count(), 0)
    for (const title of [firstPost, secondPost]) {
      assert.equal(await feed.locator('article').filter({ hasText: title }).count(), 1)
      assert.equal(db().Posts.filter((v) => v.Body === title).length, 1)
    }
    assert.equal(effects('social.publish').length, beforePosts + 2)
    check('overlapping POSTs and one lost automatic GET → one copy of each article, confirmed draft cleared')
    const intents = calls.filter(([, path]) => path.endsWith('view/send')).map(([, , a]) => a)
    assert.equal(intents.filter((a) => a === 'market.order').length, 2)
    const rendered = await auditFrames.finish()
    assert.ok(rendered.some((row) => row.busy > 0))
    check('every observed DOM state → same actor and Go revision, no blanks or rollback')
    assert.deepEqual(problems, [])
    results.push({
      name,
      version: browser.version(),
      target,
      layouts,
      rendered,
      verified,
      unintendedAlerts,
      audits,
      intents,
      http: trace.filter((e) => e.type === 'http').length,
      problems,
    })
  } catch (e) {
    console.error('Issues', JSON.stringify(problems).slice(0, 2400))
    for (const page of browser.contexts().flatMap((c) => c.pages())) {
      const msg = await page
        .locator('dialog:visible,[role=alert]')
        .allInnerTexts()
        .catch(() => [])
      if (msg.length) console.error(page.url(), msg.join(' ').slice(0, 160))
    }
    throw e
  } finally {
    await browser.close()
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
console.log(JSON.stringify({ ok: true, results }))
