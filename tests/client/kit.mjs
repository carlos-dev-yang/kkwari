// Use a fresh extraction, without the repository on Go's PATH. The
// alternative order screen has no knowledge of the default app's DOM.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { root } from '../../node/paths.mjs'
import { fingerprint } from '../../scripts/client/fingerprint.mjs'
import { verifyKit } from './kit-contents.mjs'
import { amount, browserTest, button, click, count, mobile, names, shot, until } from './support.mjs'
import { gate } from './network.mjs'

const folder = mkdtempSync(join(tmpdir(), 'kkwari external '))
const assets = join(folder, 'kkwari')
const input = join(assets, 'site/assets/order.mjs')
const archive = join(folder, 'kit.tar.gz')
const axe = readFileSync(join(root, 'node_modules/axe-core/axe.min.js'), 'utf8')
const compile = () => execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '-p', '.'],
  { cwd: assets, encoding: 'utf8', stdio: 'pipe' })

function inspect() {
  const built = JSON.parse(execFileSync(process.execPath, ['scripts/client/kit.mjs', archive], { cwd: root }))
  assert.deepEqual(built.product, fingerprint(root))
  execFileSync('tar', ['-xzf', process.env.KKWARI_CLIENT_KIT || archive, '-C', folder])
  const kit = verifyKit(assets, built.kit, join(root, 'examples/client-kit'))
  const sample = readFileSync(input, 'utf8')
  assert.doesNotMatch(sample, /\b(?:fetch|Worker|WebSocket|EventSource|XMLHttpRequest|localStorage|sessionStorage)\b|\/v1\/|\b(?:28000|3000|50000|56000)\b/)
  assert.equal(sample.match(/ from ['"]\.\/kkwari\.js['"]/g)?.length, 1)
  compile()
  // Test actual shipped types with a consumer that has no node_modules.
  const bad = [
    ['shop.ttoalKrw.getSnapshot()', 'ttoalKrw'],
    ['shop.row.getSnapshot()?.nextReference', 'nextReference'],
    ['shop.row.getSnapshot()?.products[0]?.canAddd', 'canAddd'],
    ['shop.view.getSnapshot()?.mutate.adjust?.({sku:"blue",direction:"plus"})', 'plus'],
    ['owner.controller.select(async () => 1)', 'Promise'],
    ['startKkwari("shop",{grants:["customer"]})', "Type 'string[]' is not assignable to type 'undefined'"],
  ]
  const preamble = sample + '\nasync function misuse() {\n' +
    'const owner = await startKkwari("shop")\nconst {shop} = readers(owner.controller)\n'
  writeFileSync(input, preamble + bad.map(([line]) => line).join('\n') + '\n}\n')
  try {
    assert.throws(compile, (e) => {
      assert.equal(e.status, 2)
      const errors = e.stdout.split('\n').filter((line) => line.includes('error TS'))
      assert.equal(errors.length, bad.length, e.stdout)
      for (const [index, [, expected]] of bad.entries()) {
        assert.ok(errors[index].includes('order.mjs(' + (preamble.split('\n').length + index) + ','), e.stdout)
        assert.ok(errors[index].includes(expected), e.stdout)
      }
      return true
    })
  } finally {
    writeFileSync(input, sample)
  }
  return kit
}

const custom = {
  key: 'room',
  async ready(page, stats) {
    await page.getByRole('heading', { name: '프린트 주문' }).waitFor()
    await page.locator('[data-total]').waitFor()
    assert.equal(await page.title(), '프린트 주문 · Folio')
    assert.equal(await page.locator('vite-error-overlay,nextjs-portal,#webpack-dev-server-client-overlay').count(), 0)
    assert.equal(page.workers().length, 1)
    stats.modules = await page.workers()[0].evaluate(() =>
      performance.getEntriesByType('resource').flatMap((r) => {
        const match = new URL(r.name).pathname.match(/^\/engine\/(\w+)-[0-9a-f]{16}\.wasm$/)
        return match ? [match[1]] : []
      }))
    assert.deepEqual(stats.modules, ['market'])
    assert.equal(await page.getByRole('link', { name: '스토어 열기' }).getAttribute('href'), '/shop')
  },
}

// Keep references from before teardown. Hiding or replacing the panel alone
// must not leave readable prices or callable controls in the old subtree.
async function retainPanel(page, leaving = false) {
  return page.evaluateHandle((leaving) => {
    const sheet = document.getElementById('sheet')
    const fields = [...document.querySelectorAll(
      'dd, #message, #error, #change, #approve, .item strong, .item span, .quantity',
    )]
    const artwork = [...sheet.querySelectorAll('[data-sku]')]
    const controls = [...sheet.querySelectorAll('button')]
    const approve = document.getElementById('approve').onclick
    if (!approve || !sheet.querySelector('[data-total="31000"]')) throw Error('Expected an active cart')
    const check = () => {
      const emptied = fields.every((field) => !field.textContent) && !sheet.querySelector('[data-total], li')
        && artwork.every((node) => !node.hasAttribute('data-sku'))
      const disabled = controls.every((control) =>
        control.disabled && !control.onclick && !control.hasAttribute('aria-label'))
      if (emptied && disabled) approve() // simulate a previously queued click
      return { emptied, disabled, hidden: sheet.hidden }
    }
    if (leaving) addEventListener('pagehide', () => {
      sessionStorage.setItem('kit-release-test', JSON.stringify(check()))
    }, { once: true })
    return check
  }, leaving)
}
const cleared = { emptied: true, disabled: true, hidden: true }

async function scenario({ create, db, logs, origins }) {
  const page = await create('seoyun', 'room')
  assert.equal(page.url(), origins.seoyun + '/room')
  const first = page.workers()[0]
  await amount(page, 0)
  const before = logs().length
  const invalid = await page.evaluate(async () => {
    const { startKkwari } = await import('/assets/kkwari.js')
    const codes = []
    for (const [key, options] of [
      ['shop', { grants: ['customer'] }], ['shop', { origin: '/remote' }],
      ['__proto__'], ['shop', { transport: 'http' }], ['shop'],
    ]) {
      try { await startKkwari(key, options); codes.push('OK') }
      catch (e) { codes.push(e.code) }
    }
    return codes
  })
  assert.deepEqual(invalid, [...Array(4).fill('INVALID_INPUT'), 'DUPLICATE_OWNER'])
  assert.deepEqual(count(logs().slice(before)), { http: 0, ws: 0 })
  const add = '블루 가든 한 장 더하기', less = '블루 가든 한 장 빼기'
  assert.ok(await button(page, less).isDisabled())
  assert.ok(await button(page, '주문 검토').isDisabled())
  await button(page, add).focus()
  await page.keyboard.press('Enter')
  await amount(page, 31000)
  const peer = await create('seoyun', 'shop')
  await amount(peer, 31000)
  await click(peer, add)
  await amount(peer, 56000)
  await amount(page, 56000)
  const other = await create('daon', 'room')
  await amount(other, 0)
  assert.equal(await page.getByRole('listitem').count(), 6)
  assert.ok(await page.getByText('기본 3,000원 · 50,000원 이상 무료', { exact: true }).isVisible())
  await page.mouse.move(0, 0)
  await page.evaluate(axe)
  const audit = async () => {
    const issues = await page.evaluate(async () =>
      (await window.axe.run(document)).violations.map(({ id, nodes }) => [id, nodes.map((n) => n.target)]))
    assert.deepEqual(issues, [])
  }
  await audit()
  await shot(page, 'kit-desktop')
  const mark = logs().length
  let localTransitions = 0
  for (let i = 0; i < 3; i++) {
    await click(page, '주문 검토')
    await button(page, '주문 확정').waitFor()
    assert.ok(await button(page, add).isDisabled())
    await click(page, '수량 수정')
    await button(page, '주문 검토').waitFor()
    localTransitions += 2
  }
  await button(page, '주문 검토').focus()
  await page.keyboard.press('Space')
  await button(page, '주문 확정').waitFor()
  localTransitions++
  await shot(page, 'kit-review')
  assert.equal(page.workers()[0], first)
  const local = count(logs().slice(mark))
  assert.deepEqual(local, { http: 0, ws: 0 })
  const lost = await gate(page, '**/v1/orders', { drop: true })
  const status = await gate(page, '**/v1/store/operations/*', { drop: true })
  await click(page, '주문 확정')
  await lost.captured()
  await status.captured()
  await button(page, '결과 확인').waitFor()
  assert.equal(db().Orders?.length, 1)
  assert.equal(await page.getByText('주문을 접수했습니다.', { exact: true }).count(), 0)
  await click(page, '결과 확인')
  await page.getByText('주문을 접수했습니다.', { exact: true }).waitFor()
  await amount(peer, 0)
  await amount(page, 0)
  assert.equal(db().Orders.length, 1)
  assert.equal(db().Orders[0].Amount, 56000)
  assert.equal(db().Available.blue, 82)
  const orderPosts = logs().filter((v) => v.path === '/v1/orders' && v.kind === 'POST').length
  assert.equal(orderPosts, 1)
  await page.setViewportSize(mobile)
  await click(page, add)
  await amount(page, 31000)
  await click(page, add)
  await amount(page, 56000)
  await page.mouse.move(0, 0)
  await audit()
  await shot(page, 'kit-mobile')
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), String(width))
  }
  // Use the existing independent account tab and leave a live order offer.
  await click(other, add)
  await amount(other, 31000)
  await click(other, '주문 검토')
  await button(other, '주문 확정').waitFor()
  await retainPanel(other, true)
  await other.goto(origins.daon + '/layers.svg')
  assert.deepEqual(await other.evaluate(() => JSON.parse(sessionStorage.getItem('kit-release-test'))), cleared)

  // The engine offers another review after the first removal only.
  await amount(peer, 56000)
  for (const total of [31000, 0]) {
    await click(page, '주문 검토')
    await button(page, '주문 확정').waitFor()
    const previous = await page.locator('#approve').evaluateHandle((action) => action.onclick)
    await click(peer, less)
    await amount(page, total)
    await page.getByRole('button', { name: '주문 검토', exact: true, disabled: total === 0 }).waitFor()
    assert.equal(await page.locator('#change').textContent(),
      total ? '장바구니가 바뀌었습니다. 다시 검토해 주세요.' : '장바구니가 비었습니다.')
    // A click queued before the update must not submit or overwrite the new notice.
    await previous.evaluate((submit) => submit())
    await previous.dispose()
    assert.equal(await page.locator('#message').textContent(), '')
  }
  await click(peer, '블루 가든 담기')
  await amount(peer, 31000)
  await amount(page, 31000)
  const retained = await retainPanel(page)
  await page.route('**/v1/cart', (r) =>
    r.continue({ headers: { ...r.request().headers(), authorization: 'invalid-demo-header' } }), { times: 1 })
  await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/v1/cart') && r.status() === 401),
    click(page, less),
  ])
  await page.getByRole('alert').filter({ hasText: '권한' }).waitFor()
  assert.equal(await page.locator('[data-total],li').count(), 0)
  await until(() => page.workers().length === 0, 'worker released')
  const stopped = logs().length
  assert.deepEqual(await retained.evaluate((check) => check()), cleared)
  await retained.dispose()
  await amount(peer, 31000)
  assert.deepEqual(count(logs().slice(stopped)), { http: 0, ws: 0 })
  assert.equal(db().Orders.length, 1)
  assert.equal(logs().filter((v) => v.path === '/v1/orders' && v.kind === 'POST').length, 1)
  return { local, localTransitions, orderPosts, recovered: true, invalid, typeRejections: 6, revoked: true }
}

async function readme(name) {
  const code = readFileSync(join(assets, 'README.md'), 'utf8').match(/```js\n([\s\S]+?)\n```/)[1]
  const sample = readFileSync(input)
  try {
    writeFileSync(input, code)
    compile()
    return await browserTest(name, async ({ create, logs }) => {
      const preview = await create('seoyun', 'room')
      const output = preview.locator('output')
      assert.equal(await output.textContent(), '0원')
      assert.ok(logs().every((r) => r.kind === 'GET'))
      const peer = await create('seoyun', 'shop')
      await click(peer, '블루 가든 담기')
      await amount(peer, 31000)
      await until(async () => await output.textContent() === '31,000원', 'README shows peer update')
      assert.deepEqual(logs().filter((r) => r.kind !== 'GET').map((r) => [r.kind, r.path]), [['PUT', '/v1/cart']])
      return { readme: ['0원', '31,000원'] }
    }, { assets, custom: { key: 'room', ready: (p) => p.locator('output').filter({ hasText: '0원' }).waitFor() } })
  } finally {
    writeFileSync(input, sample)
  }
}

try {
  const kit = inspect()
  const results = []
  for (const name of names) {
    const example = await readme(name)
    const app = await browserTest(name, scenario, { assets, custom, faults: ['reset', 'cart-denied'] })
    assert.equal(example.version, app.version)
    results.push({ ...app, pages: [...app.pages, ...example.pages], readme: example.readme })
  }
  console.log(JSON.stringify({ ok: true, deployment: kit, results }))
} finally {
  rmSync(folder, { recursive: true, force: true })
}
