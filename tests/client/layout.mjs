// Test real responsive layout and keyboard operation under the shipped CSP.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { suite, button, dialog, desktop, mobile, shot } from './support.mjs'
import { cases } from './expect.mjs'
const axe = readFileSync('node_modules/axe-core/axe.min.js', 'utf8')
const sizes = [
  { width: 320, height: 640 },
  mobile,
  { width: 768, height: 1024 },
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
  desktop,
]
await suite(async ({ name, create }) => {
  const failures = [],
    audits = []
  async function check(p, key, size, modal = false) {
    const { width, height } = size
    const audit = [390, 1280].includes(width)
    await p.setViewportSize(size)
    await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    const stats = await p.evaluate(async (run) => {
      const { violations = [] } = run ? await window.axe.run(document) : {}
      const root = document.querySelector('dialog[open]') || document
      const clip = [
        ...root.querySelectorAll('main h1,main h2,button,nav a,progress,select,dialog strong,#kkwari-tools a'),
      ]
        .filter((x) => x.getClientRects().length && x.clientWidth && x.scrollWidth > x.clientWidth + 2)
        .map((x) => [x.outerHTML.slice(0, 70), x.clientWidth, x.scrollWidth])
      const labels = [...root.querySelectorAll('button:not([disabled])')]
        .filter(
          (el) =>
            el.getClientRects().length &&
            !el.getAttribute('aria-label') &&
            !el.getAttribute('aria-labelledby') &&
            !el.textContent.trim(),
        )
        .map((el) => el.outerHTML.slice(0, 60))
      const bottom = [...document.querySelectorAll('#cards .details button')].map((b) =>
        Math.ceil(b.getBoundingClientRect().bottom + scrollY),
      )
      return {
        width: innerWidth,
        overflow: document.documentElement.scrollWidth - innerWidth,
        modal: root !== document,
        clip,
        labels,
        bottom,
        violations: violations.map((v) => [
          v.id,
          v.nodes.slice(0, 3).map((el) => [el.target, el.failureSummary]),
        ]),
      }
    }, audit)
    if (
      stats.width !== width ||
      stats.modal !== modal ||
      stats.overflow > 1 ||
      stats.clip.length ||
      stats.labels.length ||
      stats.violations.length ||
      (key === 'shared' &&
        width >= 1280 &&
        (stats.bottom.length !== 3 || stats.bottom.some((n) => n > height)))
    ) {
      failures.push({ key, width, height, ...stats })
      console.error(name, key, width, JSON.stringify(stats))
    }
    if (key === 'shared' && width === 1280) await shot(p, 'shared-laptop')
    audits.push({
      key,
      width,
      height,
      audit,
      modal,
      overflow: stats.overflow,
      ...(stats.bottom.length ? { actions: stats.bottom } : {}),
    })
  }
  for (const key of Object.keys(cases)) {
    const p = await create(key === 'wall' ? 'wall' : key === 'host' ? 'curator' : 'seoyun', key)
    assert.equal(await p.locator('h1:visible').count(), 1, key + ' heading')
    await p.evaluate(axe)
    for (const size of sizes) await check(p, key, size)
    if (key === 'room') {
      const choose = p.getByLabel('라이브 룸 화면', { exact: true })
      await choose.selectOption('both')
      await p.locator('[data-summary] [data-cart]').waitFor()
      for (const size of sizes) await check(p, 'room + Vue', size)
      await choose.selectOption('off')
      await p.getByText('화면 구독 0개', { exact: true }).waitFor()
      for (const size of [mobile, desktop]) await check(p, 'room detached', size)
      await choose.selectOption('main')
      await p.getByText('화면 구독 3개', { exact: true }).waitFor()
      for (const [title, css] of [
        ['스토어', 'shop'],
        ['라이브', 'live'],
        ['피드', 'feed'],
        ['라이브 룸', 'room'],
      ]) {
        await p
          .getByRole('navigation', { name: '주요 메뉴' })
          .getByRole('link', { name: title, exact: true })
          .click()
        await p.locator('main.' + css).waitFor()
        for (const size of [mobile, { width: 1280, height: 720 }]) await check(p, 'desk ' + css, size)
      }
    }
    if (['shared', 'room', 'shop'].includes(key)) {
      const open = button(p, '전송 기록')
      await open.focus()
      await p.keyboard.press('Enter')
      const panel = dialog(p, '이 탭의 전송 기록')
      await panel.waitFor()
      assert.ok(await panel.evaluate((d) => d.contains(document.activeElement)))
      for (const size of [mobile, { width: 1280, height: 720 }]) await check(p, key + ' monitor', size, true)
      await p.keyboard.press('Escape')
      await panel.waitFor({ state: 'hidden' })
      assert.ok(await open.evaluate((b) => document.activeElement === b))
    }
    await p.close()
  }
  assert.equal(failures.length, 0, 'unexpected layout or axe results')
  return { audits, violations: failures.length, axeScans: audits.filter((a) => a.audit).length }
})
