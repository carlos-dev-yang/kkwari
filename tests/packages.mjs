// Serve only standalone assets. There is no Node lab router, registry or
// database on this origin. Backend events in the second test are explicit.
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { extname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildExamples } from '../scripts/examples.mjs'
import assert from 'node:assert/strict'
import { launch } from '../scripts/browser.mjs'
import { root } from '../node/paths.mjs'
import { machine } from '../scripts/stats.mjs'

const { key, dir, packages, files } = buildExamples()
const workflows = ['booking', 'edition', 'press', 'rates', 'supply', 'vote']
assert.deepEqual(Object.keys(packages).sort(), workflows)
const pages = new Map(files.map((name) => ['/' + name, readFileSync(root + dir + '/' + name)]))
const report = { date: new Date(), machine: machine(), key, packages: {}, browsers: [] }
for (const [id, pkg] of Object.entries(packages)) {
  assert.equal(pkg.ok, true)
  const { version, wireId, sizes, cases, runs, elapsedMs } = pkg
  assert.equal(runs, cases * 6)
  assert.ok(pkg.viewChecks >= 2)
  const binary = pages.get('/' + id + '/engine.wasm')
  assert.equal(binary.includes(homedir() + '/'), false, id + ' contains a local home path')
  assert.equal(binary.includes(root), false, id + ' contains the checkout path')
  const bundle = Object.keys(sizes).filter((f) => !f.endsWith('.json'))
  let gzipBytes = 0
  for (const file of bundle) {
    assert.equal(pages.get('/' + id + '/' + file).length, sizes[file].bytes)
    gzipBytes += sizes[file].gzip9
  }
  const contract = JSON.parse(pages.get('/' + id + '/contract.json'))
  const api = await import(pathToFileURL(root + dir + '/' + id + '/index.mjs'))
  assert.equal(api.moduleName, id)
  assert.equal(api.version, contract.version)
  assert.equal(typeof api.openView, 'function')
  assert.ok(contract.commands.every((c) => c.module === id))
  assert.doesNotMatch(JSON.stringify(contract), /fixture|votesUsed|votesWritten|bookedByOwner/)
  if (id !== 'booking') assert.doesNotMatch(JSON.stringify(contract), /workshopId/)
  report.packages[id] = { version, wireId, sizes, cases, runs, elapsedMs, gzipBytes }
  if (id === 'edition') {
    // Run without a browser, using the exact same distributed entry.
    const { open, openView, externalStore } = api
    const module = await WebAssembly.compile(pages.get('/edition/engine.wasm'))
    const session = await open({ module })
    const store = externalStore(session)
    let n = 0
    const stop = store.subscribe(() => n++)
    const result = await store.dispatch('edition.quote', { copies: 101, inks: 2 }, store.getSnapshot())
    stop()
    assert.equal(n, 1)
    assert.equal(result, store.getSnapshot())
    assert.ok(Object.isFrozen(result.quote))
    assert.ok(pages.has('/edition/react.mjs') && pages.has('/edition/vue.mjs'))
    assert.equal(result.quote.totalKrw, 15760)
    await session.close()
    const { controller: c, close } = await openView({ module })
    const shown = await c.send(c.getSnapshot().actions[0], { copies: 101, inks: 2 })
    assert.equal(shown.rows[0].totalKrw, 15760)
    assert.doesNotMatch(JSON.stringify(shown), /grants|profile|phase|stamp|vendorId/)
    await close()
    assert.deepEqual(c.getSnapshot().rows, [])
  }
}
const reads = []
const server = createServer((req, res) => {
  if (req.url === '/favicon.ico') {
    res.writeHead(204)
    res.end()
    return
  }
  const payload = pages.get(req.url)
  reads.push(req.url)
  if (!payload) {
    res.writeHead(404)
    res.end()
    return
  }
  res.setHeader(
    'Content-Type',
    {
      '.mjs': 'text/javascript',
      '.wasm': 'application/wasm',
      '.html': 'text/html; charset=utf-8',
      '.json': 'application/json',
    }[extname(req.url)],
  )
  res.end(payload)
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
try {
  for (const name of (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')) {
    const browser = await launch(name)
    try {
      const page = await browser.newPage()
      page.setDefaultTimeout(6000)
      const errors = []
      page.on('pageerror', (err) => errors.push(err.message))
      page.on('console', (msg) => {
        if (['warning', 'error'].includes(msg.type())) errors.push(msg.text())
      })
      await page.goto('http://127.0.0.1:' + server.address().port + '/index.html')
      const expectPrices = async (prices) => {
        await page.getByText(new RegExp('판매처 ' + prices.length + '곳')).waitFor()
        assert.deepEqual(await page.locator('li strong').allTextContents(), prices)
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      }
      const quotePrices = async (q) => {
        await page.locator('[name=quantity]').fill(q)
        await page.getByRole('button', { name: '다시 계산' }).click()
      }
      await expectPrices(['20,000원', '21,100원', '22,000원'])
      assert.deepEqual(
        reads.filter((k) => k.endsWith('.wasm')),
        ['/supply/engine.wasm'],
      )
      if (process.env.KKWARI_SCREENSHOTS && name === 'chromium')
        await page.screenshot({
          path: process.env.KKWARI_SCREENSHOTS + '/' + name + '-prices.png',
          caret: 'initial',
        })
      await page.setViewportSize({ width: 320, height: 640 })
      await quotePrices('5')
      await expectPrices(['50,000원', '50,500원'])
      await quotePrices('25')
      await expectPrices([])
      await quotePrices('7')
      await expectPrices(['69,500원', '70,000원'])
      assert.equal(reads.filter((path) => path === '/blue.json').length, 1)
      await Promise.all([
        page.waitForResponse((res) => res.url().endsWith('/blue.json') && res.ok()),
        page.getByRole('button', { name: '가격 새로고침' }).click(),
      ])
      await page.locator('footer button:enabled').waitFor()
      await expectPrices(['69,500원', '70,000원'])
      assert.equal(reads.filter((path) => path === '/blue.json').length, 2)
      await page.getByRole('link', { name: /인쇄 견적/ }).click()
      const submit = () => page.getByRole('button', { name: '계산하기' }).click()
      const wait = (txt) => page.getByText(txt, { exact: true }).waitFor()
      await submit()
      await wait('15,760원')
      await page.locator('[name=copies]').fill('1.000000000000000001')
      await submit()
      await wait('입력값을 확인해 주세요.')
      await page.locator('[name=copies]').fill('75')
      await page.locator('[name=inks]').fill('3')
      await submit()
      await wait('19,600원')
      const facts = await page.evaluate(async () => {
        const { open, openView, externalStore } = await import('/vote/index.mjs')
        let missing
        try {
          await open({ scope: 'review' })
        } catch (e) {
          missing = e.code
        }
        const effects = [],
          phases = []
        const selected = {
          pollId: 'open',
          candidateId: 'green',
          limit: 1,
          used: 0,
          applied: false,
          resourceVersion: 1,
          requestId: 'x-7',
        }
        const applied = { ...selected, applied: true, used: 1, resourceVersion: 2 }
        const fact = (data) => new TextEncoder().encode(JSON.stringify({ kind: 'fact', data, api: 1 }))
        const perform = async (e) => {
          effects.push([e.action, e.afterMs])
          if (effects.length === 1) return fact(selected)
          if (effects.length === 2) throw new Error('unobserved write')
          return fact(applied)
        }
        const vote = await open({ scope: 'review', perform })
        vote.watch((v) => phases.push(v.phase))
        await vote.dispatch('vote.select', { pollId: 'open', candidateId: 'green' })
        const view = await vote.dispatch('vote.submit')
        await vote.close()
        return { missing, phases, effects, used: view.ballot.used }
      })
      assert.deepEqual(facts, {
        missing: 'SERVICE_REQUIRED',
        phases: ['blank', 'voteLoading', 'voteSelected', 'voteSending', 'voteUnknown', 'voteRecorded'],
        effects: [
          ['vote.select', 0],
          ['vote.submit', 0],
          ['vote.status', 180],
        ],
        used: 1,
      })
      const entries = await page.evaluate(
        (ids) => Promise.all(ids.map(async (id) => (await import('/' + id + '/index.mjs')).moduleName)),
        workflows,
      )
      assert.deepEqual(entries, workflows)
      assert.deepEqual(errors, [])
      assert.ok(reads.every((path) => pages.has(path) || path === '/favicon.ico'))
      assert.ok(reads.includes('/edition/engine.wasm') && reads.includes('/vote/engine.wasm'))
      report.browsers.push({
        name,
        entries,
        version: browser.version(),
        facts,
        supply: { resizes: 3, initialFetches: 1, explicitRefreshes: 1 },
        paths: [...new Set(reads)],
      })
      reads.length = 0
    } finally {
      await browser.close()
    }
  }
  report.ok = true
  console.log(JSON.stringify(report, null, 2))
} finally {
  await new Promise((resolve) => server.close(resolve))
}
