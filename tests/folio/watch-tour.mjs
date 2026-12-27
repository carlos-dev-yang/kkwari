import '../../node/env.mjs'
// Observe what separate sessions display during the paced tour. These checks
// use DOM text and disabled states only. No server output or test fixtures.
import assert from 'node:assert/strict'
import { launch } from '../../scripts/browser.mjs'

export async function watchTour(urls) {
  const names = (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')
  if (names.length === 1) names.push(names[0])
  const actors = ['seoyun', 'daon', 'seoyeon']
  assert.ok(names.length >= 2 && names.length <= actors.length)
  const browsers = [],
    results = [],
    issues = []
  const close = () => Promise.all(browsers.map((b) => b.close()))
  async function open(browser, name, i, screen) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } })
    page.setDefaultTimeout(12000)
    page.on('pageerror', (e) => issues.push([name, screen, e.message]))
    page.on('console', (e) => {
      if (['error', 'warning'].includes(e.type())) issues.push([name, screen, e.text()])
    })
    await page.goto(urls[actors[i]] + '/' + screen)
    await page.locator('main[data-sequence][aria-busy=false]').waitFor()
    assert.equal(await page.locator('#app').getAttribute('data-actor'), actors[i])
    if (screen === 'live') {
      await page.getByRole('button', { name: '5분', exact: true }).click()
      await page.locator('.range [aria-pressed=true]').filter({ hasText: /^5분$/ }).waitFor()
    }
    const handle = await page.evaluateHandle((screen) => {
      const history = []
      const num = (selector) => {
        const text = document.querySelector(selector)?.textContent?.replace(/[^0-9]/g, '')
        return text ? Number(text) : null
      }
      const observe = () => {
        const at = Number(document.querySelector('main')?.dataset.sequence)
        const cells =
          screen === 'shop'
            ? [
                num('.desktop-cart [data-total]'),
                document.querySelector('[data-sku=ink] button.add')?.disabled,
              ]
            : screen === 'live'
              ? ['orderCount', 'revenueKrw', 'actionCount'].map((k) =>
                  num('[data-metric="' + k + '"] strong'),
                )
              : [
                  document.querySelectorAll('article[data-post]').length,
                  ...['.reaction', '.post-tools [aria-expanded]'].map((sel) =>
                    Array.from(document.querySelectorAll('article[data-post] ' + sel), (e) =>
                      Number(e.textContent.replace(/[^0-9]/g, '')),
                    ).reduce((a, b) => a + b, 0),
                  ),
                ]
        const next = [at, ...cells]
        if (JSON.stringify(next) !== JSON.stringify(history.at(-1))) history.push(next)
      }
      new MutationObserver(observe).observe(document.getElementById('app'), {
        childList: true,
        subtree: true,
        attributes: true,
        characterData: true,
      })
      observe()
      return history
    }, screen)
    return { name, screen, page, handle, actor: actors[i], i }
  }
  try {
    const tabs = []
    for (const [i, name] of names.entries()) {
      const browser = await launch(name)
      browsers.push(browser)
      tabs.push(
        ...(await Promise.all(['shop', 'live', 'feed'].map((screen) => open(browser, name, i, screen)))),
      )
    }
    return {
      close,
      async finish() {
        await Promise.all(
          tabs
            .filter((t) => t.screen === 'live')
            .map((t) =>
              t.page.locator('[data-metric=actionCount][data-value="6"]').waitFor({ timeout: 10000 }),
            ),
        )
        for (const t of tabs.filter((t) => t.screen === 'feed')) {
          for (const i of [0, 1]) {
            const entry = t.page.locator('article[data-post]').nth(i)
            await entry.getByRole('button', { name: '댓글 1', exact: true }).waitFor()
            await entry.getByRole('button', { name: '좋아요 1', exact: true }).waitFor()
          }
        }
        for (const { name, screen, handle, actor, i } of tabs) {
          const rows = await handle.jsonValue()
          const key = name + '/' + screen
          assert.ok(rows.length >= 3, key)
          for (const [index, [seq, ...values]] of rows.entries()) {
            assert.ok(
              Number.isInteger(seq) && seq > 0 && (!index || rows[index - 1][0] <= seq),
              key + ' clock ' + JSON.stringify(rows),
            )
            assert.equal(values.includes(null), false, key)
          }
          const compact = (column) => rows.map((r) => r[column]).filter((n, i, all) => !i || n !== all[i - 1])
          if (screen === 'shop') {
            assert.deepEqual(
              compact(1),
              [
                [0, 31000, 56000, 31000, 52000, 0],
                [0, 35000, 0],
                [0, 29000, 0],
              ][i],
              key,
            )
            assert.deepEqual(compact(2), [false, true, false], key)
          }
          if (screen === 'live') {
            assert.deepEqual(compact(1), [0, 1, 2, 3, 2], key)
            assert.deepEqual(compact(2), [0, 52000, 87000, 116000, 87000], key)
            assert.deepEqual(rows.at(-1).slice(1), [2, 87000, 6], key)
          }
          if (screen === 'feed') {
            assert.deepEqual(compact(1), [3, 4, 5], key)
            assert.deepEqual(rows.at(-1).slice(1), [5, 2, 2], key)
          }
          results.push({ name, actor, screen, rows })
        }
        assert.deepEqual(issues, [])
        return results
      },
    }
  } catch (e) {
    await close()
    throw e
  }
}
