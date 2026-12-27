// Optional cold build. A fifth review-only read can produce a typed page and
// Wasm package. Only an independent Go change could allow that page or role.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'parse5'
import { launch } from '../../scripts/browser.mjs'
import { disposable } from '../../scripts/disposable.mjs'
import { fingerprint } from '../../scripts/client/fingerprint.mjs'
import { site, until } from './support.mjs'

const lab = disposable()
const browser = process.argv.includes('--browser')
const cli = (...args) => {
  const result = lab.run('./kkwari', args)
  assert.equal(result.status, 0, result.stderr + result.stdout.slice(-500))
  return JSON.parse(result.stdout)
}
const reject = (code, ...args) => {
  const result = lab.run('./kkwari', ['ui', ...args])
  assert.equal(result.status, 1, result.stderr)
  const { error } = JSON.parse(result.stdout)
  assert.equal(error.code, code)
  return error
}
function update(name, change) {
  const path = 'engine/features/stock/' + name + '.json'
  const data = JSON.parse(lab.read(path))
  change(data)
  lab.write(path, JSON.stringify(data))
}
const build = () => lab.run(process.execPath, ['scripts/client/build.mjs'])
function checkPage(html, title) {
  const nodes = [parse(html)]
  for (const node of nodes) nodes.push(...(node.childNodes ?? []))
  const tags = (name) => nodes.filter((node) => node.tagName === name)
  const text = (name) => tags(name).map((node) => node.childNodes.map((n) => n.value).join(''))
  assert.deepEqual(text('title'), [title + ' · Folio'])
  assert.deepEqual(text('h1'), [title])
  assert.deepEqual(tags('img'), [])
  assert.deepEqual(tags('script').map((s) => s.attrs.find((a) => a.name === 'src')?.value), ['/assets/app.js'])
}
try {
  cli('new', 'stock', '--api', '--json')
  const file = 'client/registration.mjs'
  const label = 'Inventory </title><script>oops()</script><img src="x"> & "Ink"'
  const entry = `  { slot: 'inventory', module: 'stock', title: ${JSON.stringify(label)}, load: () => import('./inventory.mjs') },\n`
  lab.write(file, lab.read(file).replace('export const pages = [\n', 'export const pages = [\n' + entry))
  if (browser) lab.write(file, lab.read(file) + `
pages.push({ slot: 'board', module: 'gallery', title: 'Board', load: () => import('../examples/gallery/wall.mjs') })
pages.find((page) => page.slot === 'vote').load = () => {}
`)
  lab.write('client/inventory.mjs', `import { openTask } from './browser.mjs'
import { onLeave } from '../adapters/page.mjs'
const owner = await openTask({ base: '/inventory', transport: 'ws' })
onLeave(owner.close)
const main = document.querySelector('main')
onLeave(owner.controller.watch(v => { main.textContent = String(v.rows[0]?.available ?? '') }))
`)
  reject('INVALID_OPEN', 'inventory', 'available')
  update('contract', (c) => {
    c.view.grants = ['reader']
    for (const column of c.view.columns) column.grant = 'reader'
    Object.assign(c.commands[0], { grant: 'reader', scopes: ['review'] })
  })
  assert.match(reject('INVALID_OPEN_INPUT', 'inventory', 'available').detail, /itemId/)

  // The task owns the single SKU. No initial or refresh arguments from JS.
  // Keep the fixture's independently specified request, result and failure.
  update('contract', (c) => { c.commands[0].input = {} })
  const rules = 'engine/features/stock/mod.rs'
  lab.write(rules, lab.read(rules).replace(
    'Command::Read { item_id } => Ok(Request::Read { item_id }',
    'Command::Read {} => Ok(Request::Read { item_id: "ink".to_owned() }',
  ))
  for (const name of ['read', 'reject']) update('cases/' + name, (c) => {
    c.scope = 'review'
    for (const step of c.steps) step.input = {}
  })
  update('views', ([read]) => Object.assign(read, { scope: 'review', grants: ['reader'] }))
  assert.equal(cli('check', 'stock', '--brief').ok, true)
  const generated = lab.run(process.execPath, ['scripts/client/types.mjs', '--write'])
  assert.equal(generated.status, 0, generated.stderr)
  const info = cli('ui', 'inventory', 'available')
  assert.equal(info.module, 'stock')
  assert.equal(info.fields[0].grant, 'reader')
  lab.write('tests/client/inventory.mjs', info.example)
  assert.equal(cli('ui', '--check', 'tests/client/inventory.mjs').ok, true)
  reject('INCOMPATIBLE_SLOTS', '--compose', 'inventory.available', 'shop.totalKrw')
  const good = build()
  assert.equal(good.status, 0, good.stderr)
  const ids = JSON.parse(good.stdout).modules.map((m) => m.id)
  assert.deepEqual(ids, ['stock', 'market', 'social', 'pulse', 'gallery'])
  const page = lab.read('dist/client/site/inventory.html')
  assert.match(page, /data-screen="inventory"/)
  checkPage(page, label)
  const server = await site({
    assets: join(lab.dir, 'dist/client'),
    prepare(dir) {
      if (!browser) return
      const page = join(dir, 'site/room.html')
      writeFileSync(page, readFileSync(page, 'utf8').replace('/assets/app.js', '/assets/kkwari.js'))
    },
  })
  try {
    const origin = server.origins.seoyun
    const get = (path) => fetch(origin + path, { headers: { origin } })
    for (const path of ['/inventory', '/inventory.html']) assert.equal((await get(path)).status, 404)
    const identity = await (await get('/v1/session')).json()
    assert.deepEqual(Object.keys(identity.permissions).sort(), ['gallery', 'market', 'pulse', 'social'])
    if (browser) {
      assert.equal((await get('/board')).status, 404)
      const chromium = await launch('chromium')
      try {
        const p = await chromium.newPage()
        await p.goto(origin + '/room')
        const board = await p.evaluate(async () => {
          const { startKkwari } = await import('/assets/kkwari.js')
          const owner = await startKkwari('board')
          const view = owner.controller.getSnapshot().board
          await owner.close()
          return { choice: Object.hasOwn(view.rows[0], 'choice'), write: view.actions.some((a) => a.access === 'write') }
        })
        assert.deepEqual(board, { choice: false, write: false })
        await p.goto(origin + '/vote')
        await p.locator('#start-error').waitFor({ timeout: 4500 })
        assert.match(await p.locator('#start-error').innerText(), /등록된 화면 모듈/)
        assert.equal(await p.locator('body').getAttribute('data-runtime'), 'closed')
        await until(() => p.workers().length === 0, 'the failed document released its Worker')
      } finally {
        await chromium.close()
      }
    }
  } finally {
    await server.close()
  }

  const prior = fingerprint(lab.dir)
  const template = 'client/shared/index.html'
  const original = lab.read(template)
  // A commented-out route is not the document root used by the browser.
  lab.write(template, original.replace('data-screen="shared"', 'data-screen="host"') + '\n<!-- data-screen="shared" -->')
  const wrong = build()
  assert.notEqual(wrong.status, 0, 'published host as shared')
  assert.match(wrong.stderr, /INVALID_SCREEN.*shared/)
  assert.deepEqual(fingerprint(lab.dir), prior)
  lab.write(template, original)

  // Leave the Rust catalogue and declarations intact. Diverge only after
  // binding the actual Wasm, as the Worker settings enter the build.
  const compiler = 'scripts/client/wasm.mjs'
  const input = lab.read(compiler)
  const injected = input.replace('  await session.close()', `  await session.close()
  if (id === 'gallery') binding.grants.push('operator')`)
  assert.notEqual(injected, input)
  lab.write(compiler, injected)
  const extra = build()
  assert.notEqual(extra.status, 0, 'packaged an undeclared grant')
  assert.match(extra.stderr, /MISMATCHED_SESSION.*gallery/)
  assert.deepEqual(fingerprint(lab.dir), prior)
  const changed = input.replace('    bytes,\n    binding,', `    bytes,
    binding: id === 'market' ? { ...binding, session: { ...binding.session, refresh: 'market.order' } } : binding,`)
  assert.notEqual(changed, input)
  lab.write(compiler, changed)
  const rejected = build()
  assert.notEqual(rejected.status, 0)
  assert.match(rejected.stderr, /MISMATCHED_SESSION.*market/)
  assert.deepEqual(fingerprint(lab.dir), prior)
  console.log(JSON.stringify({ ok: true, ids, entryBytes: Buffer.byteLength(entry), buildMs: good.ms, rejectedMs: rejected.ms }))
} finally {
  lab.close()
}
