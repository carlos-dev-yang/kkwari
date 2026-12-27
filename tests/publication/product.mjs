// Independent HTTP oracle. Run after npm run build, without a browser.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { HtmlValidate } from 'html-validate'
import { site } from '../client/support.mjs'

const validator = new HtmlValidate({ extends: ['html-validate:recommended'] })
export const path = '/products/blue/'
export const initial = { unitKrw: 28000, inStock: true, revision: 'blue-v1-28000-in' }
export const updated = { unitKrw: 32000, inStock: true, revision: 'blue-v1-32000-in' }
export const sold = { unitKrw: 32000, inStock: false, revision: 'blue-v1-32000-out' }
export const lower = { unitKrw: 25000, inStock: true, revision: 'blue-v1-25000-in' }
export const lowerSold = { unitKrw: 25000, inStock: false, revision: 'blue-v1-25000-out' }
export const prices = { 28000: '28,000원', 32000: '32,000원', 25000: '25,000원' }
const privateFields = /PRIVATE_|한서윤|이다온|김서연|seoyun|seoyeon|daon|curator|여름의 해안|오후의 온도|안개 숲|순환|레몬 나무|market\.|\/v1\/|<input|<form|available|quantity|cart|shipping|delivery|orderNumber|orders|account|actor|permission|grant|token|reference|nextCursor|rangeId|operations|canAdd|revisionId|sequence|reviewing|subtotalKrw|amountKrw|dueKrw|totalKrw|unitPrices|남은 수량/i
const privateValues = /\b(?:coast|forest|sun|ink|lemon)\b|"(?:UnitKrw|Items)"\s*:\s*\{|(?:24|31|35|49|52),?000원|\d+장/i

export function checkPrivacy(body, headers) {
  assert.equal(headers.has('set-cookie'), false)
  assert.doesNotMatch(body, privateFields)
  assert.doesNotMatch(body, privateValues)
  for (const [field, value] of headers) {
    assert.doesNotMatch(field + ': ' + value, privateFields)
    // HTTP dates can start with "Sun", also a catalogue code.
    assert.doesNotMatch(field === 'date' ? value.replace(/^Sun, /, '') : value, privateValues)
  }
}

async function read(url, status = 200, init) {
  const res = await fetch(url, { redirect: 'manual', ...init })
  const body = await res.text()
  assert.equal(res.status, status, (init?.method ?? 'GET') + ' ' + url + ' ' + body.slice(0, 100))
  checkPrivacy(body, res.headers)
  if (status >= 400) {
    assert.match(res.headers.get('cache-control'), /no-store/)
    assert.equal(res.headers.get('x-robots-tag'), 'noindex')
    assert.equal(res.headers.get('relay-revision'), null)
    assert.equal(res.headers.get('etag'), null)
    assert.equal(res.headers.get('link'), null)
    assert.doesNotMatch(body, /블루 가든|28,?000|32,?000|25,?000|schema\.org|blue-v1/)
  }
  return { body, headers: res.headers, status: res.status }
}

// Follow only the pinned URL verified by the test's HTML reader. These
// checks run outside the page and do not provide a value to the shop.
export async function pinned(href, status = 200) {
  const { headers, body } = await read(href, status)
  const data = JSON.parse(body)
  if (status === 409) assert.deepEqual(data, { code: 'REVISION_CHANGED' })
  else assert.equal(headers.get('relay-revision'), data.revision)
  return data
}

function checkPolicy(headers, origin) {
  const policy = headers.get('content-security-policy').split('; ')
  for (const expected of [
    "default-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'none'",
    "connect-src 'none'", "script-src 'none'", "worker-src 'none'",
    'style-src ' + origin + '/assets/product.css', 'img-src ' + origin + '/layers.svg',
  ]) assert.ok(policy.includes(expected), expected)
}

export function checkRepresentation(headers, url, revision, tag, machine = false) {
  assert.ok(tag)
  assert.equal(headers.get('etag'), tag)
  assert.equal(headers.get('relay-revision'), revision)
  assert.equal(headers.get('link'),
    '<' + url + '>; rel="canonical", <' + url + 'document.json?v=' + revision + '>; rel="alternate"; type="application/json"')
  assert.equal(headers.get('cache-control'), 'public, no-cache, must-revalidate')
  assert.equal(headers.get('x-robots-tag'), machine ? 'noindex' : null)
  checkPolicy(headers, new URL(url).origin)
}

export async function inspect(origin, expected, previous) {
  const url = origin + path
  const tags = {}
  let document, html
  for (const name of ['', 'document.json']) {
    const target = url + name
    const { headers, body } = await read(target)
    const tag = headers.get('etag')
    tags[name] = tag
    checkRepresentation(headers, url, expected.revision, tag, !!name)
    if (name) {
      assert.match(headers.get('content-type'), /^application\/json/)
      document = JSON.parse(body)
      assert.deepEqual(document, {
        protocol: 'folio.product/1', url, sku: 'blue', title: '블루 가든', ...expected,
      })
    } else {
      html = body
      assert.match(headers.get('content-type'), /^text\/html/)
      const report = await validator.validateString(body)
      assert.ok(report.valid, JSON.stringify(report.results.flatMap((r) => r.messages)))
      assert.match(body, /<h1>블루 가든<\/h1>/)
      assert.ok(body.includes(expected.revision))
      assert.deepEqual([...new Set(body.match(/[0-9,]+원/g))], [prices[expected.unitKrw]])
      assert.doesNotMatch(body, /카트|장바구니|배송비|회원|고객명|남은 수량/)
      assert.ok(body.includes(expected.inStock ? '재고 있음' : '품절'))
      assert.ok(!body.includes(expected.inStock ? '품절' : '재고 있음'))
      assert.doesNotMatch(body, /<script(?! type="application\/ld\+json")|noindex|\.wasm|app\.js/i)
    }
    const head = await read(target, 200, { method: 'HEAD' })
    assert.equal(head.body, '')
    assert.equal(head.headers.get('etag'), tag)
    assert.equal(head.headers.get('relay-revision'), expected.revision)
    assert.equal(Number(head.headers.get('content-length')), Buffer.byteLength(body))
    const cached = await read(target, 304, { headers: { 'if-none-match': tag } })
    assert.equal(cached.body, '')
    checkRepresentation(cached.headers, url, expected.revision, tag, !!name)
    assert.equal(cached.headers.get('content-security-policy'), headers.get('content-security-policy'))
    const fixed = await read(target + '?v=' + expected.revision)
    assert.equal(fixed.body, body)
    assert.equal(fixed.headers.get('x-robots-tag'), 'noindex')
    const probe = await read(target, 200, {
      headers: {
        'user-agent': 'RelayProbe-Crawler/1.0', cookie: 'user=PRIVATE_COOKIE', authorization: 'Bearer PRIVATE_KEY',
        'x-forwarded-host': 'PRIVATE_HOST.invalid', 'x-forwarded-proto': 'https',
      },
    })
    assert.equal(probe.body, body)
    assert.equal(probe.headers.get('etag'), tag)
    if (previous) {
      const stale = { headers: { 'if-none-match': previous.tags[name] } }
      assert.notEqual(tag, previous.tags[name])
      const fresh = await read(target, 200, stale)
      checkRepresentation(fresh.headers, url, expected.revision, tag, !!name)
      assert.equal(fresh.body, body)
      const changed = await read(target + '?v=' + previous.revision, 409, stale)
      if (name) assert.deepEqual(JSON.parse(changed.body), { code: 'REVISION_CHANGED' })
      else assert.match(changed.body, /변경/)
    }
  }
  assert.notEqual(tags[''], tags['document.json'])
  const otherHTML = await read(url, 200, { headers: { 'if-none-match': tags['document.json'] } })
  const otherJSON = await read(url + 'document.json', 200, { headers: { 'if-none-match': tags[''] } })
  assert.equal(otherHTML.body, html)
  assert.deepEqual(JSON.parse(otherJSON.body), document)
  return { tags, revision: document.revision, document, html }
}

export async function catalogue(run) {
  const dir = mkdtempSync(join(tmpdir(), 'folio-product-'))
  try {
    const root = resolve('backend/folio'), overlay = join(dir, 'overlay.json'), runner = join(dir, 'folio')
    const Replace = { [join(root, 'product_source.go')]: resolve('tests/publication/product-source.go') }
    writeFileSync(overlay, JSON.stringify({ Replace }))
    execFileSync('go', ['build', '-overlay=' + overlay, '-mod=readonly', '-o', runner, '.'], { cwd: root })
    return await run(runner)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export function selectSource(dir, mode) {
  writeFileSync(join(dir, 'test-catalogue'), mode)
}

export async function checkPublication() {
  const go = await site()
  try {
    const { seoyun, daon, seoyeon, curator, wall } = go.origins
    const url = seoyun + path
    const before = go.db()
    const { document } = await inspect(seoyun, initial)
    const html = await read(url)
    assert.doesNotMatch(html.body, /\/assets\/base\.css|\{\{/)
    const css = await read(seoyun + '/assets/product.css')
    assert.doesNotMatch(css.body, /\.face-|url\(|@import|\.art-(coast|sun|forest|ink|lemon)/)
    await read(url, 412, { headers: { 'if-match': '"old"' } })
    await read(url, 416, { headers: { range: 'bytes=999999-' } })
    await read(url, 304, { headers: { 'if-none-match': '"old", W/' + html.headers.get('etag') } })
    for (const other of [daon, seoyeon]) {
      const mirror = await read(other + path)
      assert.equal(mirror.body, html.body)
      checkPolicy(mirror.headers, other)
      assert.equal((await read(other + path + 'document.json')).body, (await read(url + 'document.json')).body)
    }
    for (const other of [curator, wall]) await read(other + path, 404)
    const map = await read(seoyun + '/sitemap.xml')
    assert.deepEqual([...map.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]), [url])
    assert.ok((await read(seoyun + '/robots.txt')).body.includes('Sitemap: ' + seoyun + '/sitemap.xml'))
    assert.equal((await read(url.slice(0, -1), 308)).headers.get('location'), path)
    for (const wrong of [
      '/products/coast/', '/products/blue/index.html', '/products/blue/extra',
      '/print/', '/print/document.json', '/.well-known/ai-catalog.json',
    ]) await read(seoyun + wrong, 404)
    for (const query of ['?actor=PRIVATE_USER', '?unitKrw=1', '?v=', '?v=bad', '?v=blue-v1-1000001-in',
      '?v=' + initial.revision + '&v=' + initial.revision])
      await read(url + query, 400)
    for (const target of [url, url + 'document.json', seoyun + '/sitemap.xml', seoyun + '/robots.txt'])
      await read(target, 405, { method: 'POST', body: 'PRIVATE_BODY' })
    assert.ok(go.logs().every((r) => !r.path.startsWith('/v1/')))
    assert.deepEqual(go.db(), before)
    for (const route of ['/shop', '/room', '/feed', '/v1/session', '/v1/store']) {
      const response = await fetch(seoyun + route)
      assert.equal(response.status, 200)
      assert.equal(response.headers.get('x-robots-tag'), 'noindex')
      if (!route.startsWith('/v1/')) assert.match(await response.text(), /<meta name="robots" content="noindex">/)
    }
    return document
  } finally {
    await go.close()
  }
}

export async function checkFailures(runner) {
  const statuses = {}
  for (const mode of ['gone', 'bad-price', 'bad-stock', 'unapproved', 'reclassified']) {
    const go = await site({ runner, prepare: (dir) => selectSource(dir, mode) })
    try {
      const origin = go.origins.seoyun
      const status = mode === 'gone' ? 410 : 503
      for (const file of ['', 'document.json']) {
        const result = await read(origin + path + file, status)
        statuses[mode] = result.status
        if (file) assert.deepEqual(JSON.parse(result.body), { code: mode === 'gone' ? 'GONE' : 'SOURCE_ERROR' })
        else assert.match(result.body, mode === 'gone' ? /내린 작품/ : /확인할 수 없/)
        await read(origin + path + file + '?v=' + initial.revision, status, { headers: { 'if-none-match': '*' } })
      }
      const map = await read(origin + '/sitemap.xml', mode === 'gone' ? 200 : 503)
      assert.doesNotMatch(map.body, /<loc>|blue/)
      assert.ok(go.logs().every((r) => !r.path.startsWith('/v1/')))
    } finally {
      await go.close()
    }
  }
  return statuses
}

// Run the revalidation checks even when no browser is installed. Use the
// normal order endpoint for the last sale so stock is not a DOM fixture.
async function checkRevalidation(runner) {
  const go = await site({ runner, restart: true, prepare: (dir) => selectSource(dir, 'last') })
  const origin = go.origins.seoyun
  try {
    const first = await inspect(origin, initial)
    await go.stop()
    selectSource(go.dir, 'repriced')
    await go.start()
    const current = await inspect(origin, updated, first)
    for (const [method, route, body] of [
      ['PUT', '/v1/cart', { reference: 'basket', sku: 'blue', quantity: 1, cartRevision: 1 }],
      ['POST', '/v1/orders', { reference: 'review', cartRevision: 2, dueKrw: 35000 }],
    ]) {
      const response = await fetch(origin + route, {
        method, headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
      })
      assert.equal(response.status, 200)
      await response.json()
    }
    assert.equal(go.db().Available.blue, 0)
    assert.equal(go.db().Orders[0].Amount, 35000)
    const last = await inspect(origin, sold, current)
    assert.ok((await read(origin + '/sitemap.xml')).body.includes('<loc>' + origin + path + '</loc>'))
    return [first, current, last].map(({ document }) => facts(document))
  } finally {
    await go.close()
  }
}

function facts({ unitKrw, inStock, revision }) {
  return { unitKrw, inStock, revision }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const doc = await checkPublication()
  const { statuses, changes } = await catalogue(async (runner) => ({
    statuses: await checkFailures(runner),
    changes: await checkRevalidation(runner),
  }))
  console.log(JSON.stringify({ ok: true, sku: doc.sku, ...facts(doc), fields: Object.keys(doc).sort(), changes, statuses }))
}
