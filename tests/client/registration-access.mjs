// Real account permissions may exceed those of the selected screen. Test
// the raw controller, including the rows and Offers beneath typed Readers.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch } from '../../scripts/browser.mjs'
import { site } from './support.mjs'

const server = await site({
  prepare(dir) {
    // Use the deployed SDK as a single independent document owner. Change
    // only the page entry, never a Go permission, the Worker or the SDK.
    for (const name of ['room', 'host', 'wall']) {
      const path = join(dir, 'site', name + '.html')
      const html = readFileSync(path, 'utf8')
      assert.match(html, /src="\/assets\/app\.js"/)
      writeFileSync(path, html.replace('/assets/app.js', '/assets/kkwari.js'))
    }
  },
})
let browser
try {
  browser = await launch('chromium')
  const checks = []
  for (const [actor, route, slot, role] of [
    ['seoyun', 'room', 'vote', 'voter'],
    ['seoyun', 'room', 'shared', 'voter'],
    ['seoyun', 'room', 'wall', 'audience'],
    ['seoyun', 'room', 'host', 'audience'],
    ['curator', 'host', 'host', 'curator'],
    ['curator', 'host', 'vote', 'audience'],
    ['wall', 'wall', 'vote', 'audience'],
  ]) {
    const page = await browser.newPage()
    const workers = []
    page.on('worker', (worker) => workers.push(worker))
    const response = await page.goto(server.origins[actor] + '/' + route)
    assert.equal(response.status(), 200)
    const got = await page.evaluate(async (slot) => {
      const { startKkwari } = await import('/assets/kkwari.js')
      const { startRelay } = await import('/assets/relay.js')
      const owner = await startKkwari(slot)
      const duplicate = await startRelay(slot).then(() => 'started', (e) => e.code)
      const view = owner.controller.getSnapshot()[slot]
      const choice = Object.hasOwn(view.rows[0], 'choice')
      const writes = view.actions.filter((a) => a.access === 'write').map((a) => a.action).sort()
      await owner.close()
      return { choice, writes, duplicate }
    }, slot)
    assert.equal(workers.length, 1, actor + ' / ' + slot)
    checks.push({ actor, slot, role, ...got })
    await page.close()
  }
  for (const { actor, slot, role, choice, writes, duplicate } of checks) {
    const label = actor + ' / ' + slot + ' ' + JSON.stringify({ choice, writes })
    assert.equal(duplicate, 'DUPLICATE_OWNER', label)
    assert.equal(choice, role === 'voter', label + ' private selection')
    if (role === 'audience') assert.deepEqual(writes, [], label)
    if (role === 'voter') assert.deepEqual(writes, ['gallery.cast'], label)
    if (role === 'curator') assert.ok(writes.includes('gallery.timer') && !writes.includes('gallery.cast'), label)
  }
  console.log(JSON.stringify({ ok: true, checks }))
} finally {
  await browser?.close()
  await server.close()
}
