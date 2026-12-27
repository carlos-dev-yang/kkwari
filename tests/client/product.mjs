// Follow the real document link into the private Worker. No response,
// permission, calculated amount or catalogue row is supplied by the browser.
import assert from 'node:assert/strict'
import { launch } from '../../scripts/browser.mjs'
import { amount, button, click, dialog, names, shot, site, until } from './support.mjs'
import {
  catalogue, checkPrivacy, checkRepresentation, initial, inspect, lower, lowerSold,
  path, pinned, prices, selectSource, sold, updated,
} from '../publication/product.mjs'

const product = (p) => dialog(p, '블루 가든')
const review = (p) => dialog(p, '주문 확인')
const shopLink = (p) => p.getByRole('link', { name: '스토어에서 보기', exact: true })

// Only a previously checked 200 in this browser context can back a 304.
// The Go audit measures the wire response even if the browser reports 200.
const verified = new WeakMap()

async function documentPage(page, go, proof, visits) {
  const url = go.origins.seoyun + path
  const expected = proof.document
  const offset = go.logs().length
  const r = await page.goto(url)
  const records = go.logs().slice(offset).filter((row) => row.kind === 'GET' && row.path === path)
  assert.equal(records.length, 1, 'public navigation must contact the origin once')
  const [wire] = records
  assert.equal(r.url(), url)
  assert.equal(page.url(), url)
  const headers = new Headers(await r.allHeaders())
  const dom = await page.content()
  const tag = proof.tags['']
  checkPrivacy(dom, headers)
  checkRepresentation(headers, url, expected.revision, tag)
  const visit = { url, tag, revision: expected.revision, dom }
  if (wire.status === 304) {
    assert.equal(wire.bytes, 0)
    assert.ok(r.status() === 200 || r.status() === 304)
    assert.deepEqual(verified.get(page.context()), visit, '304 requires the same verified HTML, ETag and revision')
    // Playwright may omit an automatically inserted request validator.
    const condition = await r.request().headerValue('if-none-match')
    if (condition !== null) assert.equal(condition, tag)
  } else {
    assert.equal(wire.status, 200)
    assert.equal(r.status(), 200)
    assert.equal(wire.bytes, Buffer.byteLength(proof.html))
    assert.equal(await r.text(), proof.html)
  }
  const attr = (selector, name = 'content') => page.locator(selector).getAttribute(name)
  assert.equal(await page.title(), '블루 가든 · Folio')
  assert.equal(await page.locator('h1').innerText(), '블루 가든')
  assert.equal(await attr('link[rel=canonical]', 'href'), url)
  const href = await attr('link[rel=alternate][type="application/json"]', 'href')
  assert.equal(href, url + 'document.json?v=' + expected.revision)
  const machine = await pinned(href)
  assert.deepEqual(machine, expected)
  assert.equal(await attr('meta[name=relay-revision]'), expected.revision)
  assert.equal(await attr('main', 'data-revision'), expected.revision)
  assert.equal(await attr('meta[property="og:title"]'), '블루 가든')
  assert.equal(await attr('meta[property="og:url"]'), url)
  const amountKrw = prices[expected.unitKrw]
  const status = expected.inStock ? '재고 있음' : '품절'
  const description = '블루 가든 아트 프린트. 한 장 ' + amountKrw + ' · ' + status
  assert.equal(await attr('meta[name=description]'), description)
  assert.equal(await attr('meta[property="og:description"]'), description)
  assert.equal(await attr('meta[property="product:price:amount"]'), String(expected.unitKrw))
  assert.equal(await attr('meta[property="product:price:currency"]'), 'KRW')
  assert.equal(await attr('meta[property="product:availability"]'), expected.inStock ? 'in stock' : 'out of stock')
  const price = page.locator('[data-field=unitKrw]')
  assert.equal(await price.innerText(), amountKrw)
  assert.equal(await price.getAttribute('value'), String(expected.unitKrw))
  assert.equal(await page.locator('[data-field=inStock]').innerText(), status)
  assert.equal(await attr('[data-field=inStock]', 'value'), String(expected.inStock))
  const json = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent())
  assert.deepEqual(json, {
    '@context': 'https://schema.org', '@type': 'Product', name: '블루 가든', sku: 'blue', url,
    identifier: { '@type': 'PropertyValue', propertyID: 'folio.product/1', value: expected.revision },
    offers: {
      '@type': 'Offer', priceCurrency: 'KRW', price: expected.unitKrw, url,
      availability: 'https://schema.org/' + (expected.inStock ? 'InStock' : 'OutOfStock'),
    },
  })
  assert.equal(await shopLink(page).getAttribute('href'), '/shop?sku=blue')
  assert.equal(await page.locator('input,form,button,[hidden],meta[name=robots],#app,[data-actor]').count(), 0)
  assert.equal(page.workers().length, 0)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  assert.deepEqual(await page.locator('img').evaluateAll((items) => items.map((img) => img.getAttribute('src'))),
    ['/layers.svg'])
  assert.ok(await page.locator('link[rel=stylesheet]').evaluate((link) => Boolean(link.sheet)))
  assert.ok(await page.locator('.brand img').evaluate((img) => img.naturalWidth > 0))
  assert.ok(await shopLink(page).isVisible())
  const display = { title: await page.locator('h1:visible').innerText(), rows: await page.locator('main dd:visible').allInnerTexts() }
  assert.deepEqual(display, { title: machine.title, rows: [machine.sku, status, amountKrw] })
  if (wire.status === 200) verified.set(page.context(), visit)
  visits?.push({ revision: expected.revision, http: wire.status, bytes: wire.bytes, browser: r.status() })
  return { href, machine, display }
}

// The observer brackets an actual visit with independent HTTP reads.
// No version is inferred from a private row or passed to the Worker.
async function compareShop(page, snapshot, remaining, fromCatalogue = false) {
  const { href, machine, display } = snapshot
  const before = await pinned(href)
  assert.deepEqual(before, machine)
  const row = page.locator('li[data-sku="blue"]')
  if (fromCatalogue) await row.locator('.product').click()
  else await shopLink(page).click()
  const detail = product(page)
  await detail.waitFor()
  if (!fromCatalogue) assert.equal(page.url(), new URL('/shop?sku=blue', href).href)
  assert.equal(await page.locator('meta[name=robots]').getAttribute('content'), 'noindex')
  assert.equal(page.workers().length, 1)
  assert.equal(await page.locator('body').getAttribute('data-modules'), 'market')
  assert.equal(await page.locator('[data-product-revision]').count(), 0, 'the private UI cannot assert a public revision')
  const sku = await row.getAttribute('data-sku')
  const title = await detail.getByRole('heading').innerText()
  const price = await detail.locator('.detail-desc strong:visible').innerText()
  const quantity = await detail.locator('.detail-desc span:visible').innerText()
  assert.equal(quantity, '아트 프린트 · 남은 수량 ' + remaining + '장')
  const status = { 84: '재고 있음', 83: '재고 있음', 1: '재고 있음', 0: '품절' }[remaining]
  const art = detail.getByRole('img', { name: title, exact: true })
  assert.ok(await art.isVisible())
  assert.ok((await art.getAttribute('class')).split(' ').includes('art-' + sku))
  assert.equal(await row.locator('strong').innerText(), title)
  assert.equal(await row.locator('.price').innerText(), price)
  assert.deepEqual(await pinned(href), before)
  assert.deepEqual({ title, rows: [sku, status, price] }, display)
}

async function normal(browser) {
  const go = await site()
  const errors = []
  const page = await browser.newPage({ locale: 'ko-KR', viewport: { width: 1220, height: 792 } })
  const plain = await browser.newPage({ javaScriptEnabled: false, viewport: { width: 320, height: 660 } })
  const origin = go.origins.seoyun
  try {
    page.on('pageerror', (e) => errors.push(e.message))
    const before = go.db()
    const version = await inspect(origin, initial)
    const snapshot = await documentPage(page, go, version)
    assert.deepEqual(await documentPage(plain, go, version), snapshot)
    await shot(plain, 'product-nojs')
    await shot(page, 'product')
    assert.deepEqual(go.db(), before)
    assert.ok(go.logs().every((r) => r.kind === 'GET' || r.kind === 'HEAD'))
    const allowed = new Set([path, path + 'document.json', '/assets/product.css', '/layers.svg'])
    assert.deepEqual(go.logs().filter((r) => !allowed.has(r.path)), [])
    const offset = go.logs().length
    await compareShop(page, snapshot, 84)
    assert.deepEqual(go.logs().slice(offset).filter((r) => r.path.startsWith(path)).map((r) => r.path),
      [path + 'document.json', path + 'document.json'])
    assert.deepEqual(go.logs().filter((r) => r.path.startsWith('/v1/')).map((r) => r.path).sort(),
      ['/v1/changes/socket', '/v1/session', '/v1/store'])
    await click(product(page), '장바구니에 담기')
    await amount(page, 31000)
    assert.deepEqual(await inspect(origin, initial), version)
    await click(page, '주문하기')
    await amount(review(page), 31000)
    await click(review(page), '주문 확정')
    await dialog(page, '내 주문').waitFor()
    const state = go.db()
    assert.equal(state.Orders.length, 1)
    assert.equal(state.Orders[0].Amount, 31000)
    assert.equal(state.Available.blue, 83)
    assert.deepEqual(await inspect(origin, initial), version)
    await click(dialog(page, '내 주문'), '닫기')
    await compareShop(page, snapshot, 83, true)
    assert.ok(await button(product(page), '장바구니에 담기').isEnabled())
    assert.deepEqual(errors, [])
    return [{ key: 'product-nojs' }, { key: 'product', revision: version.revision, paid: 31000 }]
  } finally {
    await Promise.all([plain.close(), page.close(), go.close()])
  }
}

async function change(browser, runner) {
  const go = await site({ restart: true, runner, prepare: (dir) => selectSource(dir, 'last') })
  const origin = go.origins.seoyun
  const context = await browser.newContext({ locale: 'ko-KR' })
  const page = await context.newPage(), earlier = await context.newPage()
  const errors = []
  context.on('weberror', (e) => errors.push(e.error().message))
  try {
    const visits = []
    const before = await inspect(origin, initial)
    const first = await documentPage(earlier, go, before, visits)
    assert.deepEqual(await documentPage(page, go, before, visits), first)
    await compareShop(page, first, 1)
    await click(product(page), '장바구니에 담기')
    await amount(page, 31000)
    await click(page, '주문하기')
    await amount(review(page), 31000)
    const cart = go.db()
    assert.equal(cart.Available.blue, 1)
    assert.deepEqual(cart.Carts.seoyun.Items, { blue: 1 })
    assert.equal(cart.Orders?.length ?? 0, 0)
    // Hold the actual request before Go sees it. Change the source and
    // reconnect the same origin and DB. Forward the original bytes once.
    let reply, failed, beforeRequest
    await page.route('**/v1/orders', async (route) => {
      try {
        assert.equal(route.request().postDataJSON().dueKrw, 31000)
        await go.stop()
        selectSource(go.dir, 'repriced')
        await go.start()
        // A catalogue change may legitimately advance the cart version.
        // Compare the rejected order with the DB immediately before receipt.
        beforeRequest = go.db()
        const response = await route.fetch({ maxRetries: 0, maxRedirects: 0 })
        await route.fulfill({ response })
        reply = [response.status(), await response.json()]
      } catch (error) {
        failed = error
        await route.abort().catch(() => {})
      }
    }, { times: 1 })
    await click(review(page), '주문 확정')
    await until(() => failed || reply, 'old price reaches Go')
    if (failed) throw failed
    assert.deepEqual(reply, [409, { code: 'STALE_RESOURCE' }])
    assert.deepEqual(go.db(), beforeRequest)
    assert.equal(beforeRequest.Available.blue, 1)
    assert.deepEqual(beforeRequest.Carts.seoyun.Items, { blue: 1 })
    assert.equal(beforeRequest.Orders?.length ?? 0, 0)
    const current = await inspect(origin, updated, before)
    await pinned(first.href, 409)
    const refreshed = await documentPage(page, go, current, visits)
    // A document already open is a snapshot. Its link carries only a SKU.
    assert.equal(await earlier.locator('[data-field=unitKrw]').innerText(), '28,000원')
    await compareShop(earlier, refreshed, 1)
    assert.ok(await button(product(earlier), '장바구니에 담기').isDisabled())
    await click(product(earlier), '닫기')
    await amount(earlier, 35000)
    await click(earlier, '주문하기')
    await amount(review(earlier), 35000)
    await click(review(earlier), '주문 확정')
    await dialog(earlier, '내 주문').waitFor()
    assert.equal(go.db().Orders.length, 1)
    assert.equal(go.db().Orders[0].Amount, 35000)
    assert.equal(go.db().Available.blue, 0)
    const last = await documentPage(page, go, await inspect(origin, sold, current), visits)
    await shot(page, 'product-sold')
    await compareShop(page, last, 0)
    assert.ok(await button(product(page), '장바구니에 담기').isDisabled())
    assert.equal(go.logs().filter((r) => r.kind === 'POST' && r.path === '/v1/orders').length, 2)
    assert.deepEqual(errors, [])
    return [{ key: 'product-repriced', stale: reply[0], paid: 35000, visits }, { key: 'product-sold', remaining: 0 }]
  } finally {
    await context.close()
    await go.close()
  }
}

async function checkReview(page, blue, subtotal, delivery) {
  const panel = review(page)
  await amount(panel, 52000)
  assert.deepEqual(await panel.locator('.cart-desc strong').allInnerTexts(), ['블루 가든', '오후의 온도'])
  assert.deepEqual(await panel.locator('.cart-desc > span').allInnerTexts(), [blue + ' · 1장', '24,000원 · 1장'])
  assert.deepEqual(await panel.locator('.totals dd').allInnerTexts(), [subtotal, delivery, '52,000원'])
  await until(() => button(panel, '주문 확정').isEnabled(), 'review permits confirmation')
}

// A different unit price and delivery fee can leave the total unchanged.
// Keep the real tab in its review, with an independent JS-off reader.
async function sameTotal(browser, runner) {
  const go = await site({ restart: true, runner, prepare: (dir) => selectSource(dir, 'last') })
  const origin = go.origins.seoyun
  const page = await browser.newPage({ locale: 'ko-KR', reducedMotion: 'reduce', viewport: { width: 1280, height: 850 } })
  const reader = await browser.newPage({ javaScriptEnabled: false })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const orders = () => go.logs().filter((r) => r.kind === 'POST' && r.path === '/v1/orders').length
  try {
    const before = await inspect(origin, initial)
    const first = await documentPage(page, go, before)
    await compareShop(page, first, 1)
    const worker = page.workers()[0]
    await click(product(page), '장바구니에 담기')
    await amount(page, 31000)
    await click(page, '오후의 온도 담기')
    await amount(page, 52000)
    await click(page, '주문하기')
    await checkReview(page, '28,000원', '52,000원', '무료')
    const cart = go.db().Carts.seoyun
    assert.equal(cart.Version, 3)
    assert.deepEqual(cart.UnitKrw, { blue: 28000, sun: 24000 })
    assert.deepEqual(await inspect(origin, initial), before)
    assert.deepEqual(await documentPage(reader, go, before), first)
    await shot(page, 'product-equal-review')

    await go.stop()
    await page.locator('#network').waitFor()
    await review(page).getByRole('status').filter({ hasText: '최신 금액' }).waitFor()
    assert.ok(await button(review(page), '주문 확정').isDisabled())
    selectSource(go.dir, 'same-total')
    await go.start()
    await page.locator('#network').waitFor({ state: 'hidden' })
    await review(page).waitFor({ state: 'detached' })
    await page.locator('.review-change').filter({ hasText: '주문 확인을 닫았습니다' }).waitFor()
    assert.equal(page.workers()[0], worker)
    const revised = go.db().Carts.seoyun
    assert.equal(revised.Version, 4)
    assert.deepEqual(revised.Items, { blue: 1, sun: 1 })
    assert.deepEqual(revised.UnitKrw, { blue: 25000, sun: 24000 })
    assert.equal(go.db().Available.blue, 1)
    assert.equal(orders(), 0)
    assert.equal(go.db().Orders?.length ?? 0, 0)
    await shot(page, 'product-equal-invalidated')

    // No simultaneous snapshot is promised across these documents.
    assert.equal(await reader.locator('[data-field=unitKrw]').innerText(), '28,000원')
    await pinned(first.href, 409)
    const current = await inspect(origin, lower, before)
    const fresh = await documentPage(reader, go, current)
    await click(page, '안내 닫기')
    await compareShop(page, fresh, 1, true)
    assert.ok(await button(product(page), '장바구니에 담기').isDisabled())
    await click(product(page), '닫기')
    await click(page, '주문하기')
    await checkReview(page, '25,000원', '49,000원', '3,000원')
    assert.equal(orders(), 0)
    await shot(page, 'product-equal-rechecked')
    await click(review(page), '주문 확정')
    await dialog(page, '내 주문').waitFor()
    const state = go.db()
    assert.equal(orders(), 1)
    assert.equal(state.Orders.length, 1)
    assert.equal(state.Orders[0].Amount, 52000)
    assert.deepEqual(state.Orders[0].UnitKrw, { blue: 25000, sun: 24000 })
    assert.equal(state.Available.blue, 0)
    assert.equal(state.Available.sun, 71)
    await pinned(fresh.href, 409)
    const last = await documentPage(reader, go, await inspect(origin, lowerSold, current))
    await click(dialog(page, '내 주문'), '닫기')
    await compareShop(page, last, 0, true)
    assert.ok(await button(product(page), '장바구니에 담기').isDisabled())
    assert.equal(page.workers()[0], worker)
    assert.deepEqual(errors, [])
    return { key: 'product-same-total', revision: [cart.Version, revised.Version], paid: state.Orders[0].Amount,
      orders: orders(), stock: state.Available.blue }
  } finally {
    await Promise.all([reader.close(), page.close(), go.close()])
  }
}

const results = []
// The catalogue group runs the independent document and failure-only checks
// once per build. This group exercises each actual browser and its Worker.
await catalogue(async (runner) => {
  for (const name of names) {
    const browser = await launch(name)
    try {
      const pages = [...await normal(browser), ...await change(browser, runner), await sameTotal(browser, runner)]
      results.push({ name, version: browser.version(), pages })
    } finally {
      await browser.close()
    }
  }
})
console.log(JSON.stringify({ ok: true, results }))
