import assert from 'node:assert/strict'
import { readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { launch } from '../scripts/browser.mjs'
import { start } from '../server/main.mjs'
import { root } from '../node/cores.mjs'

const server = await start(0)
const dir = process.env.KKWARI_SCREENSHOTS
if (dir) mkdirSync(dir, { recursive: true })
const browsers = (process.env.KKWARI_BROWSERS || 'chromium').split(',')

async function check(name) {
  const browser = await launch(name)
  const errors = []
  const calls = []
  let shots = 0
  try {
    const page = await browser.newPage({
      viewport: { width: 1536, height: 1024 },
      locale: 'ko-KR',
      timezoneId: 'Asia/Seoul',
      reducedMotion: 'reduce',
    })
    page.setDefaultTimeout(7000)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (msg) => {
      if (['warning', 'error'].includes(msg.type())) errors.push(msg.text())
    })
    page.on('request', (r) => calls.push(r.url()))
    page.on('response', (r) => {
      if (r.status() >= 400) errors.push(r.url() + ' ' + r.status())
    })
    const shot = async (key, fullPage = false) => {
      // Playwright's WebKit capture injects an inline stylesheet to sync
      // animations. Keep the full assertions and the actual site CSP in both
      // browsers. Collect optional screenshots in Chromium, as in Studio.
      if (!dir || name !== 'chromium') return
      await page.screenshot({ path: join(dir, name + '-' + key + '.png'), fullPage, caret: 'initial' })
      shots++
    }
    const byId = (id) => page.locator('#' + id)
    const click = async (id) => byId(id).click()
    const visible = async (s) => page.getByText(s, { exact: true }).first().waitFor()
    const phase = async (value) => page.locator('#hint[data-phase="' + value + '"]').waitFor()
    const ready = async () => {
      await phase('ready')
      await page.locator('#compare:enabled').waitFor()
    }
    const noOverflow = async () => {
      const bad = await page.evaluate(() =>
        [
          document.documentElement,
          ...document.querySelectorAll('main,aside,dialog[open],.heading,.head,.panels,button'),
        ]
          .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
          .map((el) => [el.id || el.tagName, el.scrollWidth, el.clientWidth]),
      )
      assert.deepEqual(bad, [])
    }
    const close = async (id) => page.locator('#' + id + ' [aria-label="닫기"]').click()
    const compare = async () => {
      await click('compare')
      await visible('6개 경로 일치')
      assert.equal(await page.locator('#matrix td[data-ok=true]').count(), 6)
      await noOverflow()
    }
    const newRun = async (example, scope = 'review') => {
      await click('restart')
      await page.locator('select[name=example]').selectOption(example)
      await page.locator('select[name=scope]').selectOption(scope)
      await page.getByRole('button', { name: '실험 시작' }).click()
      if (example === 'booking') await ready()
      else await page.locator('#compare:enabled').waitFor()
    }
    await page.goto(server.url)
    await ready()
    const ids = await page.locator('[id]').evaluateAll((nodes) => nodes.map((n) => n.id))
    assert.equal(new Set(ids).size, ids.length)
    assert.equal(await page.title(), 'kkwari · Engine Lab')
    assert.equal(page.url(), server.url + '/')
    assert.equal(await byId('title').innerText(), '리소그래프 포스터 워크숍')
    assert.equal(await byId('label').innerText(), '예약 제안 만들기')
    assert.equal(await byId('connection').innerText(), '엔진 연결됨')
    assert.equal(
      await page.locator('picture img').evaluate((img) => img.complete && img.naturalWidth > 0),
      true,
    )
    assert.deepEqual(await page.locator('#timeline code').allTextContents(), [
      'engine.open',
      'workshop.read',
      'ready',
    ])
    assert.equal(await page.locator('vite-error-overlay, nextjs-portal').count(), 0)
    await noOverflow()
    await shot('main')
    assert.ok(!calls.some((c) => c.endsWith('guard.wasm')))
    const metadata = await (await fetch(calls.find((c) => c.endsWith('manifest.mjs')))).text()
    assert.doesNotMatch(metadata, /requestSchema|votesUsed|votesWritten|requestId/)
    const staticFacts = await (await fetch(server.url + '/workshop.json')).json()
    const ld = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent())
    assert.equal(ld.name, staticFacts.title)
    assert.equal(ld.startDate, staticFacts.startsAt)
    assert.equal(ld.location.name, staticFacts.venue)
    await click('state-tab')
    assert.deepEqual(JSON.parse(await byId('snapshot').textContent()).workshop, staticFacts)
    await page.keyboard.press('ArrowRight')
    assert.equal(await byId('tools-tab').getAttribute('aria-selected'), 'true')
    await click('cli-tab')
    await visible('./kkwari verify')
    await click('events-tab')
    await page.locator('#timeline button').first().click()
    await byId('detail').waitFor()
    assert.equal(JSON.parse(await byId('detail-json').textContent()).event.type, 'open')
    await page.keyboard.press('Escape')
    await click('primary')
    await phase('awaitingConfirmation')
    assert.equal(await byId('seats').innerText(), '잔여 1석')
    await click('primary')
    await visible('예약 제안 검토')
    await shot('review')
    await page.keyboard.press('Escape')
    await phase('awaitingConfirmation')
    assert.equal(await byId('review').isVisible(), false)
    assert.equal(await page.evaluate(() => document.activeElement.id), 'primary')
    await byId('drop').check()
    await click('primary')
    await click('approve')
    await phase('confirmed')
    await visible('잔여 0석')
    assert.deepEqual((await page.locator('#timeline code').allTextContents()).slice(-4), [
      'reservation.confirm',
      'outcomeUnknown',
      'reservation.status',
      'confirmed',
    ])
    await compare()
    assert.match(await byId('numbers').innerText(), /입력 3회.*상태 8단계.*API 4회/)
    await shot('comparison')
    const [download] = await Promise.all([page.waitForEvent('download'), click('download')])
    const file = await download.path()
    const trace = JSON.parse(readFileSync(file, 'utf8'))
    assert.equal(trace.frames.length, 8)
    assert.doesNotMatch(JSON.stringify(trace), /token|cookie|generation|authorization/i)
    const replay = JSON.parse(execFileSync(root + 'kkwari', ['replay', file, '--json']))
    assert.equal(replay.ok, true)
    assert.equal(replay.runs, 6)
    await close('comparison')

    calls.length = 0
    await page.goto(server.url + '/?mode=native')
    await ready()
    assert.equal(await byId('mode').inputValue(), 'native')
    await byId('compete').check()
    await click('invoke')
    await phase('awaitingConfirmation')
    await click('tools-tab')
    const tool = JSON.parse(await byId('tool-result').textContent())
    assert.deepEqual(tool.actions, ['reservation.status'])
    assert.ok(!tool.operation)
    await click('events-tab')
    await click('primary')
    await click('approve')
    await phase('conflict')
    await compare()
    assert.equal(await byId('outcome').textContent(), 'conflict')
    await close('comparison')
    assert.ok(calls.some((c) => c.endsWith('/engine/send')))
    assert.ok(
      !calls.some((c) => c.endsWith('.wasm') || c.endsWith('/api/effect') || c.endsWith('/api/booking')),
    )
    await byId('mode').selectOption('wasm')
    await ready()
    assert.equal(await byId('seats').innerText(), '잔여 1석')

    await newRun('booking', 'propose')
    await click('primary')
    await phase('awaitingConfirmation')
    await visible('결과 다시 확인')
    assert.equal(await byId('approve').isVisible(), false)
    await newRun('booking', 'public')
    assert.equal(await byId('label').textContent(), '워크숍 다시 조회')
    await newRun('booking')
    await click('primary')
    await phase('awaitingConfirmation')
    await click('primary')
    await click('decline')
    await phase('closed')

    calls.length = 0
    await newRun('edition')
    await visible('15,760원')
    await page.locator('input[name=copies]').fill('75')
    await page.locator('input[name=inks]').fill('3')
    await page.getByRole('button', { name: '견적 계산하기' }).click()
    await visible('19,600원')
    await shot('quote')
    await click('undo')
    await visible('15,760원')
    assert.ok(!calls.some((c) => c.endsWith('/api/effect') || c.endsWith('/api/booking')))
    await compare()
    assert.match(await byId('numbers').innerText(), /API 0회/)
    await close('comparison')
    const generated = async (phase) => {
      await page.locator('#generated[data-phase="' + phase + '"]').waitFor()
      await page.locator('#compare:enabled').waitFor()
    }
    const voteButton = page.locator('form[data-command="vote.submit"] button')
    const candidate = page.locator('#generated select[name=candidateId]')
    for (const mode of ['native', 'wasm']) {
      await page.goto(server.url + '/?example=supply&mode=' + mode)
      await generated('blank')
      await page.locator('#generated input[name=itemId]').fill('blue')
      await page.locator('#generated input[name=quantity]').fill('2')
      await click('invoke')
      await generated('compared')
      const prices = async () => JSON.parse(await page.locator('#generated-result pre').textContent()).supply
      assert.deepEqual((await prices()).choices, [
        { vendorId: 'a', totalKrw: 3300 },
        { vendorId: 'b', totalKrw: 3300 },
      ])
      const resize = page.locator('form[data-command="supply.resize"]')
      await page.locator('details:has(form[data-command="supply.resize"]) summary').click()
      await resize.locator('input[name=quantity]').fill('3')
      await resize.locator('button').click()
      await page
        .getByText(/"totalKrw": 4300/)
        .first()
        .waitFor({ state: 'attached' })
      assert.deepEqual((await prices()).choices, [
        { vendorId: 'b', totalKrw: 4300 },
        { vendorId: 'a', totalKrw: 4700 },
      ])
      await noOverflow()
      await compare()
      assert.match(await byId('numbers').innerText(), /입력 2회.*API 1회/)
      await close('comparison')
      await page.goto(server.url + '/?example=vote&mode=' + mode)
      await generated('blank')
      await noOverflow()
      await candidate.selectOption('green')
      if (mode === 'wasm') await click('invoke')
      else await page.getByRole('button', { name: '후보 선택' }).click()
      await generated('voteSelected')
      assert.equal(await voteButton.textContent(), '초록에 투표하기')
      assert.equal(await candidate.inputValue(), 'green')
      if (mode === 'wasm') {
        assert.equal(await byId('notification').isVisible(), false)
        assert.equal(await byId('tools-tab').getAttribute('data-unread'), 'true')
      }
      await noOverflow()
      if (mode === 'wasm') await shot('vote')
      await byId('drop').check()
      await voteButton.click()
      await generated('voteRecorded')
      await visible('사용 1표 · 남은 횟수 0회')
      await compare()
      assert.match(await byId('numbers').innerText(), /API 3회/)
      await close('comparison')
      await newRun('vote', 'propose')
      await generated('blank')
      await click('invoke')
      await generated('voteSelected')
      assert.equal(await voteButton.count(), 0)
      assert.deepEqual(await page.locator('#tool-list summary').allTextContents(), ['vote_select'])
      await newRun('vote', 'public')
      await generated('blank')
      assert.ok(await byId('invoke').isDisabled())
      assert.equal(await page.locator('#generated button').count(), 0)
    }
    await newRun('vote')
    await generated('blank')
    await byId('compete').check()
    await click('invoke')
    await generated('voteSelected')
    await voteButton.click()
    await generated('voteFull')
    await compare()
    await close('comparison')
    await newRun('booking')
    for (const [width, height] of [
      [1440, 900],
      [1280, 720],
      [1024, 768],
      [961, 720],
      [768, 1024],
      [390, 844],
      [320, 640],
    ]) {
      await page.setViewportSize({ width, height })
      await noOverflow()
      if (width === 390) await shot('mobile', true)
      if (width === 1280) await shot('laptop')
      if (width <= 390) {
        await compare()
        if (width === 390) await shot('mobile-compare')
        await close('comparison')
      }
    }
    await click('primary')
    await phase('awaitingConfirmation')
    await click('primary')
    await noOverflow()
    await click('approve')
    await phase('confirmed')
    await noOverflow()

    calls.length = 0
    await page.goto(server.url + '/plain.html')
    await visible('ready')
    await page.getByRole('button', { name: '예약 제안 만들기' }).click()
    await visible('awaitingConfirmation')
    assert.equal(await page.getByRole('button', { name: '예약 확정' }).count(), 0)
    await page.getByRole('button', { name: '결과 조회' }).click()
    await visible('awaitingConfirmation')
    await noOverflow()

    assert.ok(!calls.some((c) => c.endsWith('manifest.mjs') || c.endsWith('inspector.mjs')))
    const noJS = await browser.newPage({ javaScriptEnabled: false })
    await noJS.goto(server.url)
    assert.equal(await noJS.locator('h1:visible').innerText(), staticFacts.title)
    assert.equal(await noJS.locator('#date').getAttribute('datetime'), staticFacts.startsAt)
    assert.equal(await noJS.locator('#primary').isDisabled(), true)
    await noJS.close()
    assert.deepEqual(errors, [])
    console.log(
      name,
      browser.version(),
      'PASS · browser Wasm, remote native, 6-way replay, CLI trace, scopes, local quote, generated vote and price list, plain and JS-off ·',
      shots,
      'screenshots',
    )
  } finally {
    await browser.close()
  }
}

try {
  for (const name of browsers) await check(name)
} finally {
  await server.close()
}
