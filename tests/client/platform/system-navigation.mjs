// Run an independent control against the system framework without Playwright.
// The helper retains exactly one ephemeral website data store for all views.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { site } from '../support.mjs'
import { root } from '../../../node/paths.mjs'
import { fingerprint } from '../../../scripts/client/fingerprint.mjs'
import { compileWebKit } from './compile.mjs'
import { embedded } from './embedded.mjs'

const tmp = mkdtempSync(join(tmpdir(), 'kkwari-system-navigation-'))
const ids = new Set()
const record = {
  name: 'system-wk',
  target: 90,
  completed: 0,
  reads: 0,
  writes: 0,
  product: fingerprint(root),
  ok: false,
}
let app, browser
try {
  const helper = compileWebKit(tmp)
  app = await site()
  browser = await embedded(helper)
  record.version = browser.version
  for (let i = 0; i < record.target; ++i) {
    const start = app.logs().length
    const page = i === 0 ? browser.page : await browser.newPage()
    await page.goto(app.origins.seoyun + '/shop')
    await page.wait(() => !!document.querySelector('main[data-revision] [data-total="0"]'), 'empty cart')
    const [id, instances] = await page.run(() => [
      document.body.dataset.engine,
      performance.getEntriesByName('kkwari.instance.market').length,
    ])
    assert.ok(id && !ids.has(id), 'Each new view starts a new app')
    assert.equal(instances, 1)
    ids.add(id)
    assert.equal(await page.close(), 0, 'Release the handle before opening the next view')
    const reads = app
      .logs()
      .slice(start)
      .filter((row) => row.path === '/v1/store' && row.kind === 'GET').length
    assert.equal(reads, 1)
    record.reads += reads
    record.completed++
    if (record.completed % 15 === 0) console.error('system-wk tabs', record.completed)
  }
  record.engines = ids.size
  record.writes = app.logs().filter((row) => row.kind !== 'GET').length
  assert.equal(record.writes, 0)
  assert.deepEqual(browser.events, [])
  assert.deepEqual(fingerprint(root), record.product)
  record.ok = true
} finally {
  try {
    await browser?.finish()
  } finally {
    await app?.close()
    rmSync(tmp, { recursive: true, force: true })
    console.log(JSON.stringify(record, null, 2))
  }
}
