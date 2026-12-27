import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { startCatalogue } from '../server/catalogue.mjs'
import { start as lab } from '../server/main.mjs'
import { reader } from '../publication/source.mjs'
import { site } from '../publication/site.mjs'
import { compilePlan } from '../publication/plan.mjs'
import { publish } from '../publication/publish.mjs'
import { currentRelease } from '../publication/release.mjs'
import { listen } from '../publication/http.mjs'
import {
  backend,
  edit,
  expected,
  noLeak,
  origin,
  read,
  scratch,
  fetchJson,
} from './publication/harness.mjs'
import { inspect } from './publication/oracle.mjs'
const cli = promisify(execFile)

test('real public reads, native/Wasm parity, every rendered field and language, no ambient state', async (t) => {
  const { service, source, plan, file } = await backend(t)
  const wasm = reader(plan, service.connection, 'wasm')
  t.after(() => wasm.close())
  const a = await site(plan, source, { origin }),
    b = await site(plan, wasm, { origin })
  const c = await site(plan, source, { origin, mode: 'hybrid' })
  assert.deepEqual(a.files, b.files)
  const scripts = [...c.files].filter(([key]) => key.endsWith('.mjs'))
  assert.equal(scripts.length, 1)
  assert.match(scripts[0][0], /\/current\.mjs$/)
  assert.doesNotMatch(
    scripts[0][1].toString(),
    /node_modules|WebAssembly|import\s*[{(]|Authorization|press\.estimate|ReactDOM/,
  )
  assert.ok(scripts[0][1].length < 8192)
  assert.doesNotMatch(c.files.get('/').toString(), /<script type="module"/)
  assert.equal(service.calls.length, 9)
  assert.deepEqual(
    service.calls.map((c) => c.action),
    Array(3).fill(['press.estimate', 'press.estimate', 'workshop.read']).flat(),
  )
  assert.equal(service.drafts(), 0)
  const db = new DatabaseSync(file, { readOnly: true })
  assert.equal(db.prepare('select count(*) as n from saved').get().n, 0)
  db.close()
  const documents = new Map()
  let facts = 0
  for (const path of expected.pages) {
    const doc = JSON.parse(a.files.get(path + 'document.json'))
    assert.deepEqual(c.files.get(path + 'document.json'), a.files.get(path + 'document.json'))
    const projected = await a.get(a.pages.get(path).id)
    assert.deepEqual(doc, projected)
    assert.ok(Object.isFrozen(projected) && Object.isFrozen(projected.rows))
    assert.throws(() => {
      projected.title = 'mutated'
    })
    const rows = path.endsWith('/print/')
      ? expected.print
      : path.includes('workshops')
        ? expected.workshop
        : []
    const html = a.files.get(path).toString()
    const txt = a.files.get(path + 'document.txt').toString()
    facts += (await inspect(html, doc, txt, rows)).fields
    await inspect(c.files.get(path).toString(), doc, txt, rows)
    assert.ok(!html.includes('<script type="module"'))
    assert.equal(doc.demo, true)
    documents.set(doc.url, doc)
  }
  assert.equal(facts, 36)
  for (const doc of documents.values()) {
    for (const { url, title } of doc.links) assert.equal(documents.get(url).title, title)
    for (const { url } of doc.translations) {
      const other = documents.get(url)
      assert.deepEqual(other.rows, doc.rows)
      assert.ok(other.translations.some((t) => t.url === doc.url))
    }
  }
  for (const [path, bytes] of a.files) {
    if (!path.startsWith('/assets/')) noLeak(bytes, [service.connection.key, service.connection.url])
    assert.doesNotMatch(path, /\.(mjs|wasm)$/)
  }
  assert.throws(() => reader(plan, { ...service.connection, scope: 'review' }), {
    code: 'PUBLIC_CONNECTION_REQUIRED',
  })
  assert.throws(() => reader({ ...plan, wireId: 'wrong' }, service.connection), { code: 'STALE_ENGINE' })
  assert.throws(() => reader(plan, { ...service.connection, url: 'http://outside.test/prices' }), {
    code: 'INVALID_URL',
  })
  for (const bad of [
    'https://user@foo.test',
    'https://foo.test/path',
    'http://foo.test',
    'https://foo.test?a=1',
    'https://a&b.example',
    'https://x"y.example',
  ]) {
    await assert.rejects(site(plan, source, { origin: bad }), { code: /^INVALID_/ })
  }
  assert.equal(service.calls.length, 9)
})

test('public routes, crawlers, link graph, sitemap, content negotiation and version pins', async (t) => {
  const { open, service, stop } = await backend(t)
  const { url } = await open()
  await stop()
  const get = (path, headers, method = 'GET') =>
    fetch(url + path, { method, headers, redirect: 'manual' })
  assert.equal(
    await (await get('/robots.txt')).text(),
    'User-agent: *\nAllow: /\nSitemap: ' + origin + '/sitemap.xml\n',
  )
  const xml = await get('/sitemap.xml')
  assert.match(xml.headers.get('content-type'), /^application\/xml/)
  assert.deepEqual(
    [...(await xml.text()).matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]),
    expected.pages.map((p) => origin + p),
  )
  const schema = await get('/schema/document-v1.json')
  assert.match(schema.headers.get('content-type'), /^application\/schema\+json/)
  assert.equal((await schema.json()).properties.protocol.const, expected.protocol)
  for (const path of expected.pages) {
    const base = await get(path)
    assert.equal(base.status, 200)
    const content = await base.text()
    assert.match(base.headers.get('content-type'), /^text\/html/)
    assert.equal(base.headers.get('x-robots-tag'), null)
    assert.equal(base.headers.get('set-cookie'), null)
    assert.equal(base.headers.get('vary'), 'Accept, Accept-Encoding')
    const revision = base.headers.get('relay-revision')
    assert.match(base.headers.get('link'), new RegExp('document.json\\?v=' + revision))
    for (const agent of expected.agents) {
      const r = await get(path, {
        'user-agent': agent,
        accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
      })
      assert.equal(await r.text(), content, agent)
      assert.equal(r.headers.get('relay-revision'), revision)
      assert.equal(r.headers.get('set-cookie'), null)
    }
    for (const [name, accept] of [
      ['document.json', 'application/json'],
      ['document.txt', 'text/plain'],
      ['index.md', 'text/markdown'],
    ]) {
      const route = path + name + '?v=' + revision
      const a = await get(route),
        b = await get(path, { accept })
      assert.equal(a.status, 200)
      assert.equal(b.status, 200)
      assert.equal(b.headers.get('content-location'), route)
      assert.equal(a.headers.get('x-robots-tag'), 'noindex')
      assert.equal(b.headers.get('relay-revision'), revision)
      assert.equal(a.headers.get('access-control-allow-origin'), '*')
      assert.equal(await a.text(), await b.text())
      const stale = await get(path + name + '?v=' + '0'.repeat(64))
      assert.equal(stale.status, 409)
      assert.equal(stale.headers.get('access-control-allow-origin'), '*')
      assert.match(stale.headers.get('cache-control'), /no-store/)
      assert.equal((await get(route + '&v=' + revision)).status, 400)
    }
  }
  for (const { path, method, status } of expected.failures) {
    if (path === '/current') continue
    const r = await get(path, {}, method)
    assert.equal(r.status, status, path)
    assert.equal(r.headers.get('x-robots-tag'), 'noindex')
    assert.match(r.headers.get('cache-control'), /no-store/)
  }
  for (const [path, to] of Object.entries(expected.redirects)) {
    const r = await get(path + '?ignored=yes')
    assert.equal(r.status, 308)
    assert.equal(r.headers.get('location'), to)
  }
  assert.equal((await get('/print/', { accept: 'image/png' })).status, 406)
  assert.equal(
    (await get('/print/', { accept: 'text/html;q=0,application/json;q=0.8' })).headers
      .get('content-type')
      .split(';')[0],
    'application/json',
  )
  assert.equal(
    (await get('/print/', { accept: 'text/html,*/*;q=0.1', 'user-agent': 'GPTBot' })).headers
      .get('content-type')
      .split(';')[0],
    'text/html',
  )
  assert.equal((await get('/print/', { 'accept-encoding': '*;q=0' })).status, 406)
  const tags = new Set()
  for (const coding of ['identity', 'gzip', 'br']) {
    const headers = { 'accept-encoding': coding }
    const a = await get('/print/', headers)
    const tag = a.headers.get('etag')
    assert.equal(a.headers.get('content-encoding') ?? 'identity', coding)
    assert.ok(tag)
    tags.add(tag)
    assert.ok((await a.text()).includes('28,060원'))
    const head = await get('/print/', headers, 'HEAD')
    assert.equal(head.headers.get('content-length'), a.headers.get('content-length'))
    assert.equal(head.headers.get('etag'), tag)
    assert.equal(await head.text(), '')
    const cached = await get('/print/', { ...headers, 'if-none-match': '"old", W/' + tag })
    assert.equal(cached.status, 304)
    assert.equal(cached.headers.get('etag'), tag)
    assert.equal(await cached.text(), '')
    assert.equal((await get('/print/', { ...headers, 'if-match': '"bad"' })).status, 412)
  }
  assert.equal(tags.size, 3)
  assert.equal(
    (await get('/print/', { 'accept-encoding': 'br;q=0,gzip;q=0,identity' })).headers.get(
      'content-encoding',
    ),
    null,
  )
  assert.equal(service.calls.length, 3)
})

test('no search-engine impersonation or stale workshop metadata in private Lab and Studio', async (t) => {
  const { service } = await backend(t)
  const app = await lab(0, { studio: service.connection })
  t.after(app.close)
  for (const agent of ['Googlebot/2', 'GPTBot', 'Yeti', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot']) {
    const r = await fetch(app.url + '/studio', {
      method: 'HEAD',
      headers: { 'user-agent': agent, accept: 'text/html,*/*;q=0.8' },
    })
    assert.match(r.headers.get('content-type'), /^text\/html/)
    assert.equal(r.headers.get('x-robots-tag'), 'noindex')
  }
  assert.equal(service.calls.length, 0)
  for (const key of ['vote', 'edition']) {
    const r = await fetch(app.url + '/?example=' + key)
    assert.equal(r.headers.get('x-robots-tag'), 'noindex')
    const html = await r.text()
    assert.doesNotMatch(html, /application\/ld\+json|workshop.json|리소그래프 포스터 워크숍/)
    assert.ok(html.includes(key === 'vote' ? '포스터 색상 투표' : '리소그래프 인쇄 견적'))
  }
})

test('Rust rejects the whole plan with an exact location before the first external operation', async (t) => {
  const dir = scratch(t)
  const { service } = await backend(t)
  const original = read('publication/reads/estimates.json')
  const invalid = [
    ['reads/estimates', (d) => (d.inputs[1].inks = '2'), 'INVALID_TYPE', 'inputs[1].inks'],
    ['reads/estimates', (d) => (d.inputs[1].copies = false), 'INVALID_TYPE', 'inputs[1].copies'],
    ['reads/estimates', (d) => (d.inputs[1].inks = null), 'INVALID_TYPE', 'inputs[1].inks'],
    ['reads/estimates', (d) => (d.inputs[1].copies = 0), 'OUT_OF_RANGE', 'inputs[1].copies'],
    ['reads/estimates', (d) => (d.inputs[1].role = 'review'), 'UNKNOWN_FIELD', 'inputs[1].role'],
    ['reads/estimates', (d) => (d.inputs[1] = d.inputs[0]), 'DUPLICATE_ITEM', 'inputs[1]'],
    ['reads/estimates', (d) => (d.contract = 1), 'CONTRACT_MISMATCH', 'contract'],
    ['reads/estimates', (d) => (d.action = 'press.save'), 'PUBLIC_READ_REQUIRED', 'action'],
    ['reads/estimates', (d) => (d.action = 'press.status'), 'PUBLIC_READ_REQUIRED', 'action'],
    ['reads/estimates', (d) => (d.action = 'vote.select'), 'PUBLIC_READ_REQUIRED', 'action'],
    ['reads/estimates', (d) => (d.fields[0] = 'vendorId'), 'PRIVATE_FIELD', 'fields[0]'],
    ['reads/estimates', (d) => d.fields.push('futureField'), 'PRIVATE_FIELD', 'fields[8]'],
    ['reads/estimates', (d) => d.fields.push('totalKrw'), 'DUPLICATE_ITEM', 'fields[8]'],
    ['reads/estimates', (d) => (d.url = 'https://arbitrary.test'), 'UNKNOWN_FIELD', 'url'],
    [
      'reads/estimates',
      original.replace('"copies":201', '"copies":201.0'),
      'INVALID_TYPE',
      'inputs[1].copies',
    ],
    [
      'reads/estimates',
      original.replace('"copies":201', '"copies":201,"\\u0063opies":201'),
      'DUPLICATE_KEY',
      'inputs[1].copies',
    ],
    [
      'reads/estimates',
      original.replace('"copies":201', '"copies":9007199254740992'),
      'OUT_OF_RANGE',
      'inputs[1].copies',
    ],
    ['reads/poster', (d) => d.fields.push('remainingSeats'), 'PRIVATE_FIELD', 'fields[4]'],
    ['reads/poster', (d) => (d.inputs[0].workshopId = 1), 'INVALID_TYPE', 'inputs[0].workshopId'],
    ['pages/print', (d) => (d.read = 'ghost'), 'UNKNOWN_READ', 'read'],
    ['pages/print', (d) => (d.summary = '  '), 'INVALID_TEXT', 'summary'],
    ['pages/print', (d) => (d.path = '/a/../b/'), 'INVALID_ROUTE', 'path'],
    ['pages/print', (d) => (d.path = '//other.example/'), 'INVALID_ROUTE', 'path'],
    ['pages/print', (d) => (d.questions[0] = false), 'INVALID_TYPE', 'questions[0]'],
    ['pages/print', (d) => (d.questions[1] = d.questions[0]), 'DUPLICATE_ITEM', 'questions[1]'],
    ['pages/print', (d) => (d.path = '/en/current/'), 'INVALID_ROUTE', 'path'],
    ['pages/print', (d) => (d.path = '/studio/'), 'INVALID_ROUTE', 'path'],
    ['pages/print', (d) => (d.path = '/'), 'DUPLICATE_ROUTE', 'path'],
    ['pages/print', (d) => (d.links = ['ghost']), 'BROKEN_LINK', 'links[0]'],
    ['pages/print', (d) => (d.translations = ['poster']), 'INVALID_TRANSLATION', 'translations[0]'],
    ['pages/print', (d) => (d.version = 2), 'OUT_OF_RANGE', 'version'],
    ['pages/print', (d) => (d.html = '<b>title</b>'), 'UNKNOWN_FIELD', 'html'],
    ['pages/poster', (d) => (d.title = 'duplicate'), 'TITLE_SOURCE', 'title'],
    ['site', (d) => (d.live = ['poster']), 'INVALID_LIVE_BINDING', 'live[0]'],
    ['site', (d) => (d.moved[0].to = 'missing'), 'BROKEN_LINK', 'moved[0].to'],
    ['site', (d) => d.gone.push('/print/'), 'DUPLICATE_ROUTE', 'gone[1]'],
    ['site', (d) => (d.live = 'false'), 'INVALID_TYPE', 'live'],
  ]
  for (const [file, mutate, code, suffix] of invalid) {
    edit(dir)(file, mutate)
    assert.throws(
      () => compilePlan(dir),
      (e) => {
        assert.deepEqual(
          [e.diagnostic.code, e.diagnostic.path, e.diagnostic.file],
          [code, '$.' + file.replace('/', '.') + '.' + suffix, file + '.json'],
        )
        return true
      },
      file + ' ' + suffix,
    )
  }
  const change = edit(dir)
  change('reads/estimates', (d) => (d.inputs[1].copies = '201'))
  await assert.rejects(
    cli('./kkwari', ['docs', 'publish', '--source', dir, '--out', join(dir, 'out')], {
      env: {
        ...process.env,
        KKWARI_PUBLIC_ENDPOINT: service.connection.url,
        KKWARI_PUBLIC_TOKEN: service.connection.key,
      },
    }),
    (e) => {
      assert.equal(JSON.parse(e.stdout).error.path, '$.reads.estimates.inputs[1].copies')
      assert.equal(e.stdout.includes(service.connection.key), false)
      return true
    },
  )
  assert.equal(existsSync(join(dir, 'out')), false)
  assert.equal(service.calls.length, 0)
})

test('request-time changes never mix snapshots or silently replace a previous good release', async (t) => {
  let failAt,
    seen = 0
  const b = await backend(t, {
    beforeRequest({ action }) {
      if (action === 'press.estimate' && ++seen === failAt) change()
    },
  })
  const db = new DatabaseSync(b.file)
  t.after(() => db.close())
  const change = () =>
    db
      .prepare('UPDATE offers SET unitKrw=? WHERE vendorId=?')
      .run(expected.changed.unitKrw, expected.changed.vendor)
  const dir = scratch(t)
  const fixed = await b.open(),
    dynamic = await b.open('request'),
    hybrid = await b.open('hybrid')
  const a = publish(fixed.snapshot, dir)
  assert.equal(publish(fixed.snapshot, dir).id, a.id)
  const snapshot = await fetchJson(fixed.url + '/print/document.json')
  const initial = await fetchJson(dynamic.url + '/print/document.json')
  assert.deepEqual(snapshot, initial)
  failAt = seen + 2
  await assert.rejects(async () => publish(await site(b.plan, b.source, { origin }), dir), {
    code: 'MIXED_REVISIONS',
  })
  assert.equal(read(join(dir, 'current')).trim(), a.id)
  assert.deepEqual(await fetchJson(hybrid.url + '/print/document.json'), snapshot)
  const updated = await fetchJson(dynamic.url + '/print/document.json')
  assert.deepEqual(
    updated.rows.map((r) => r.totalKrw),
    expected.changed.totals,
  )
  assert.notEqual(updated.revision, initial.revision)
  assert.equal((await fetch(dynamic.url + '/print/document.json?v=' + initial.revision)).status, 409)
  const newer = publish(await site(b.plan, b.source, { origin }), dir)
  assert.notEqual(a.id, newer.id)
  const stable = await listen(() => currentRelease(dir))
  t.after(stable.close)
  assert.deepEqual(await fetchJson(stable.url + '/print/document.json'), updated)
  writeFileSync(join(a.webRoot, 'print/index.html'), 'changed')
  assert.throws(() => publish(fixed.snapshot, dir), { code: 'DAMAGED_RELEASE' })
  assert.equal(read(join(dir, 'current')).trim(), newer.id)
  const current = () =>
    fetchJson(hybrid.url + '/current', {
      method: 'POST',
      headers: { accept: 'application/json' },
      body: new URLSearchParams({ copies: '201', inks: '2' }),
    })
  assert.equal((await current()).rows[0].totalKrw, expected.changed.totals[1])
  await b.stop()
  await assert.rejects(async () => publish(await site(b.plan, b.source, { origin }), dir), {
    code: 'SOURCE_UNAVAILABLE',
  })
  assert.equal(read(join(dir, 'current')).trim(), newer.id)
  assert.deepEqual(await fetchJson(hybrid.url + '/print/document.json'), snapshot)
  assert.deepEqual(await fetchJson(stable.url + '/print/document.json'), updated)
  for (const [url, options] of [
    [dynamic.url + '/print/'],
    [
      hybrid.url + '/current',
      { method: 'POST', body: new URLSearchParams({ copies: '201', inks: '2' }) },
    ],
  ]) {
    const r = await fetch(url, options)
    assert.equal(r.status, 503)
    assert.equal(r.headers.get('x-robots-tag'), 'noindex')
    assert.ok(r.headers.get('retry-after'))
    assert.match(r.headers.get('cache-control'), /no-store/)
    assert.doesNotMatch(await r.text(), /28,|원|Bearer|sqlite/)
  }
  assert.equal((await fetch(dynamic.url + '/en/')).status, 200, 'an editorial page needs no service')
  assert.equal(db.prepare('select count(*) as n from saved').get().n, 0)
})

test('public form and raw JSON use Rust, duplicate and coerced fields never reach the server', async (t) => {
  const { service, open } = await backend(t)
  const { url } = await open('hybrid')
  const json = 'application/json',
    form = 'application/x-www-form-urlencoded'
  const post = (body, type = json, accept = json, extra = {}) =>
    fetch(url + '/current', { method: 'POST', body, headers: { 'content-type': type, accept, ...extra } })
  const n = service.calls.length
  for (const [raw, type, code] of [
    ['{"copies":"101","inks":2}', json, 'INVALID_TYPE'],
    ['{"copies":101,"inks":2.0}', json, 'INVALID_TYPE'],
    ['{"copies":101,"inks":1e0}', json, 'INVALID_TYPE'],
    ['{"copies":101,"copies":201,"inks":2}', json, 'DUPLICATE_KEY'],
    ['{"copies":101,"inks":null}', json, 'INVALID_TYPE'],
    ['{"copies":101,"inks":true}', json, 'INVALID_TYPE'],
    ['{"copies":101,"inks":2,"action":"press.save"}', json, 'UNKNOWN_FIELD'],
    ['{"copies":101,"inks":5}', json, 'OUT_OF_RANGE'],
    ['{"copies":101}', json, 'MISSING_FIELD'],
    ['copies=0101&inks=2', form, 'INVALID_FORMAT'],
    ['copies=2e2&inks=2', form, 'INVALID_FORMAT'],
    ['copies=201&inks=2&%69nks=2', form, 'DUPLICATE_KEY'],
    ['copies=1&inks=%XX', form, 'INVALID_ENCODING'],
    [Buffer.from([0xff]), form, 'INVALID_ENCODING'],
    [Buffer.from([0xff]), json, 'INVALID_JSON'],
  ]) {
    const r = await post(raw, type)
    assert.equal(r.status, 400, String(raw))
    const data = await r.json()
    assert.equal(data.diagnostic.code, code)
    assert.match(data.diagnostic.path, /^\$/)
    assert.match(r.headers.get('cache-control'), /no-store/)
  }
  for (const [response, status] of [
    [await post('{}', 'text/plain'), 415],
    [await post('{}', json, 'image/png'), 406],
    [await post('{}', json, json, { origin: 'https://wrong.test' }), 403],
    [await post('x'.repeat(4097)), 413],
    [await fetch(url + '/current'), 405],
  ])
    assert.equal(response.status, status)
  assert.equal(service.calls.length, n)
  const lookup = await post('{"copies":101,"inks":2}')
  assert.match(lookup.headers.get('cache-control'), /private, no-store/)
  assert.equal(lookup.headers.get('x-robots-tag'), 'noindex')
  const doc = await lookup.json()
  assert.equal(doc.revision, lookup.headers.get('relay-revision'))
  assert.equal(doc.kind, 'result')
  const html = await post('copies=101&inks=2', form, 'text/html')
  assert.equal(html.headers.get('relay-revision'), doc.revision)
  await inspect(await html.text(), doc, null, [expected.print[0]])
  assert.equal(service.calls.length, n + 2)
  assert.equal(service.drafts(), 0)
})

test('a read-only SQLite file can be attached and a malformed service cannot produce a page', async (t) => {
  const { file, plan } = await backend(t)
  const s = await startCatalogue({ file, scope: 'public', readOnly: true })
  t.after(() => s.close())
  const r = reader(plan, s.connection)
  t.after(() => r.close())
  assert.deepEqual((await r.collect()).estimates, expected.print)
  for (const response of [
    '{"kind":"fact","api":1,"data":{},"data":{}}',
    '{"kind":"fact","api":1,"data":{"copies":"101","inks":2}}',
    '{"kind":"failure","code":"FORBIDDEN"}',
    '{"kind":"failure","code":"NOT_FOUND"}',
    'not JSON',
  ]) {
    const b = await backend(t, {
      beforeRequest(_, res) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(response)
      },
    })
    await assert.rejects(site(plan, b.source, { origin }), { code: 'SOURCE_UNAVAILABLE' })
    assert.equal(b.service.calls.length, 1)
  }
})

test('a changed renderer cannot silently diverge from the approved facts or alter an approved release', async (t) => {
  const { audit } = await import('../publication/audit.mjs')
  const { open, service, plan } = await backend(t)
  const { snapshot } = await open()
  const doc = await snapshot.get('print')
  const cases = [
    ['/print/', '<title>', '<title>stale'],
    ['/print/', '<h1>', '<h1 hidden>'],
    ['/print/', 'property="og:title" content="', 'property="og:title" content="stale'],
    ['/print/', 'rel="canonical" href="', 'rel="canonical" href="/other'],
    ['/print/', '"@type":"WebPage","url":"', '"@type":"WebPage","url":"stale'],
    ['/print/', '>19,060원<', '>1원<'],
    ['/print/', 'value="19060"', 'value="19061"'],
    ['/print/document.json', '"totalKrw":19060', '"totalKrw":1'],
    ['/print/document.txt', '28,060원', '28,061원'],
    ['/print/index.md', '19,060원', '19,061원'],
  ]
  for (const [file, from, to] of cases) {
    const files = new Map(snapshot.files)
    const raw = files.get(file).toString()
    assert.ok(raw.includes(from), from)
    files.set(file, Buffer.from(raw.replace(from, to)))
    assert.throws(() => audit(doc, files), { code: 'REPRESENTATION_MISMATCH' })
  }
  const copy = structuredClone(plan)
  copy.reads.estimates.fields.push('vendorId')
  assert.throws(() => reader(copy, service.connection), { code: 'UNVERIFIED_PLAN' })
  const dir = scratch(t)
  snapshot.files.get('/print/')[0] = 0
  assert.throws(() => publish(snapshot, dir), { code: 'UNCHECKED_RELEASE' })
  assert.equal(existsSync(join(dir, 'current')), false)
})

test('an external backend replaces the local service without UI edits or exposing the credential', async (t) => {
  const { createServer } = await import('node:http')
  const { once } = await import('node:events')
  const key = 'private-server-test-token'
  const title = '종이 & 잉크 "</script><script>alert(1)</script>"'
  let date = '2027-03-20T14:00:00+09:00'
  const calls = []
  const provider = createServer(async (req, res) => {
    assert.equal(req.url, '/v1/facts')
    assert.equal(req.headers.authorization, 'Bearer ' + key)
    assert.equal(req.method, 'POST')
    const chunks = []
    for await (const bytes of req) chunks.push(bytes)
    const { action, input } = JSON.parse(Buffer.concat(chunks))
    calls.push({ action, input })
    assert.ok(['press.estimate', 'workshop.read'].includes(action))
    const market = {
      ...input,
      reference: 'independent-test-draft',
      revision: 912,
      offers: [{ vendorId: 'supplierX', unitKrw: 1100, inventory: 3, deliveryKrw: 900 }],
    }
    const event = {
      checkedAt: 1800000000000,
      workshop: {
        ...input,
        title,
        venue: 'Hall & A',
        startsAt: date,
        endsAt: '2027-03-20T16:00:00+09:00',
        remainingSeats: 0,
        resourceVersion: 13,
      },
    }
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ kind: 'fact', api: 1, data: action === 'press.estimate' ? market : event }))
  })
  provider.listen(0, '127.0.0.1')
  await once(provider, 'listening')
  t.after(() => new Promise((resolve) => provider.close(resolve)))
  const endpoint = 'http://127.0.0.1:' + provider.address().port + '/v1/facts'
  const out = scratch(t)
  const run = () =>
    cli('./kkwari', ['docs', 'publish', '--origin', 'https://print.example', '--out', out], {
      env: { ...process.env, KKWARI_PUBLIC_ENDPOINT: endpoint, KKWARI_PUBLIC_TOKEN: key },
    })
  const { stdout } = await run()
  noLeak(stdout, [key, endpoint])
  const result = JSON.parse(stdout)
  assert.ok(result.ok)
  assert.deepEqual(calls, [
    { action: 'press.estimate', input: { copies: 101, inks: 2 } },
    { action: 'press.estimate', input: { copies: 201, inks: 2 } },
    { action: 'workshop.read', input: { workshopId: 'ws-7' } },
  ])
  const { files } = currentRelease(out)
  const poster = JSON.parse(files.get('/workshops/poster/document.json'))
  assert.equal(poster.demo, false)
  assert.equal(poster.title, title)
  assert.equal(poster.url, 'https://print.example/workshops/poster/')
  assert.deepEqual(
    JSON.parse(files.get('/print/document.json')).rows.map((r) => r.totalKrw),
    [18860, 27960],
  )
  const html = files.get('/workshops/poster/').toString()
  assert.ok(html.includes('&lt;/script&gt;'))
  assert.doesNotMatch(html, /<script>alert/)
  for (const bytes of files.values())
    noLeak(bytes, [key, endpoint, 'independent-test-draft', 'supplierX'])
  date = '2027-02-30T11:20:00+09:00'
  await assert.rejects(run(), (e) => {
    assert.equal(JSON.parse(e.stdout).error.code, 'INVALID_PUBLIC_TIME')
    return true
  })
  assert.equal(read(join(out, 'current')).trim(), result.release.id)
})

test('the original HTML stays portable without an experimental form API or a custom link relation', async (t) => {
  const fixture = await backend(t)
  for (const mode of ['static', 'hybrid', 'request']) {
    const app = await fixture.open(mode)
    for (const path of expected.pages) {
      const response = await fetch(app.url + path)
      const source = await response.text()
      assert.equal(response.status, 200)
      const problem = mode + ' ' + path
      assert.doesNotMatch(source, /<form\b[^>]*\s(?:toolname|tooldescription|toolautosubmit)\b/i, problem)
      assert.doesNotMatch(source, /<link\b[^>]*\brel="ai-catalog"/i, problem)
      assert.match(
        source,
        /<link rel="describedby" type="application\/ai-catalog\+json" href="\/\.well-known\/ai-catalog\.json">/,
        problem,
      )
      assert.ok(
        response.headers
          .get('link')
          .includes('<' + origin + '/.well-known/ai-catalog.json>; rel="ai-catalog"'),
        problem,
      )
      assert.equal(/<form\b/.test(source), mode !== 'static' && path.endsWith('/print/'), problem)
    }
  }
})

test('from an origin alone both indexes resolve the five pages, their pinned markdown and typed facts in every mode', async (t) => {
  const b = await backend(t)
  for (const mode of ['static', 'hybrid', 'request']) {
    const app = await b.open(mode)
    const get = (path, accept) => fetch(app.url + path, { headers: accept ? { accept } : {} })
    const home = await get('/')
    assert.match(home.headers.get('link'), /\/\.well-known\/ai-catalog\.json>; rel="ai-catalog"/)
    assert.match(await home.text(), /rel="describedby" type="text\/plain" href="\/llms\.txt"/)
    const index = await get('/llms.txt', 'text/plain'),
      raw = await index.text()
    const json = await get('/.well-known/ai-catalog.json', 'application/ai-catalog+json')
    assert.match(json.headers.get('content-type'), /^application\/ai-catalog\+json/)
    assert.equal(json.headers.get('access-control-allow-origin'), '*')
    const catalogue = await json.text()
    assert.equal(catalogue, await (await get('/.well-known/ard.json')).text())
    noLeak(catalogue)
    noLeak(raw)
    const { specVersion, entries } = JSON.parse(catalogue)
    assert.equal(specVersion, '1.0')
    assert.equal(entries.length, expected.pages.length)
    assert.equal(new Set(entries.map((e) => e.identifier)).size, entries.length)
    const found = []
    for (const entry of entries) {
      const target = new URL(entry.url)
      const path = target.pathname.replace(/document\.json$/, '')
      found.push(path)
      assert.equal(target.origin, origin)
      assert.equal(entry.displayName, expected.titles[path])
      assert.ok(entry.representativeQueries.length >= 2 && entry.representativeQueries.length <= 5)
      assert.equal(entry.type, 'application/json')
      const doc = await fetchJson(app.url + target.pathname + target.search)
      assert.equal(target.search, '?v=' + doc.revision)
      assert.equal(doc.title, entry.displayName)
      assert.equal(doc.summary, entry.description)
      const pinned = path + 'index.md' + target.search
      assert.ok(raw.includes('[' + doc.title + '](' + origin + pinned + ')'))
      const md = await get(pinned, 'text/markdown')
      assert.equal(md.headers.get('relay-revision'), doc.revision)
      assert.equal(md.headers.get('x-robots-tag'), 'noindex')
      const prose = await md.text()
      assert.equal(await (await get(path, 'text/markdown')).text(), prose)
      noLeak(prose)
      for (const literal of ['# ' + doc.title, doc.summary, ...doc.paragraphs, entry.url])
        assert.ok(prose.includes(literal), literal)
      if (path.endsWith('/print/')) {
        assert.deepEqual(doc.rows, expected.print)
        for (const v of doc.lang === 'ko' ? ['19,060원', '28,060원'] : ['19,060 KRW', '28,060 KRW'])
          assert.ok(prose.includes(v))
      }
    }
    assert.deepEqual(found.sort(), expected.pages)
  }
  assert.equal(b.service.drafts(), 0)
})

test('localized form failures never echo input or claim a successful estimate', async (t) => {
  const b = await backend(t)
  const app = await b.open('hybrid')
  const before = b.service.calls.length
  for (const prefix of ['', '/en']) {
    const r = await fetch(app.url + prefix + '/current', {
      method: 'POST',
      headers: { accept: 'text/html' },
      body: new URLSearchParams({ copies: '<script>bad', inks: 'false' }),
    })
    assert.equal(r.status, 400)
    assert.equal(r.headers.get('content-language'), prefix ? 'en' : 'ko')
    assert.match(r.headers.get('content-type'), /^text\/html/)
    const html = await r.text()
    assert.ok(html.includes('href="' + prefix + '/print/"'))
    assert.ok(html.includes(prefix ? 'Check the input' : '입력 내용을 확인해 주세요'))
    assert.doesNotMatch(html, /script|bad|false|19,060/)
    assert.equal(r.headers.get('x-robots-tag'), 'noindex')
    assert.match(r.headers.get('cache-control'), /no-store/)
  }
  assert.equal(b.service.calls.length, before)
})

test('a running static origin keeps its prior release on failed switch, and can roll back without the business service', async (t) => {
  const b = await backend(t)
  const dir = scratch(t)
  const snapshot = () => site(b.plan, b.source, { origin })
  const first = publish(await snapshot(), dir)
  const app = await listen(() => currentRelease(dir))
  t.after(app.close)
  const url = app.url + '/print/document.json'
  const old = await fetchJson(url)
  assert.deepEqual(old.rows, expected.print)
  const db = new DatabaseSync(b.file)
  db.prepare('update offers set unitKrw=? where vendorId=?').run(
    expected.changed.unitKrw,
    expected.changed.vendor,
  )
  db.close()
  const next = publish(await snapshot(), dir)
  assert.deepEqual(await fetchJson(url), old)
  await app.reload()
  const changed = await fetchJson(url)
  assert.deepEqual(
    changed.rows.map((r) => r.totalKrw),
    expected.changed.totals,
  )
  assert.equal((await fetch(url + '?v=' + old.revision)).status, 409)
  publish(await site(b.plan, b.source, { origin: 'https://elsewhere.test' }), dir)
  await assert.rejects(app.reload(), { code: 'RESTART_REQUIRED' })
  const point = (id) => writeFileSync(join(dir, 'current'), id + '\n')
  point('broken')
  await assert.rejects(app.reload(), { code: 'INVALID_RELEASE' })
  assert.deepEqual(await fetchJson(url), changed)
  await b.stop()
  point(first.id)
  await app.reload()
  assert.deepEqual(await fetchJson(url), old)
  point(next.id)
  writeFileSync(join(next.webRoot, 'print/index.html'), 'bad')
  await assert.rejects(app.reload(), { code: 'DAMAGED_RELEASE' })
  assert.deepEqual(await fetchJson(url), old)
})

test('overlapping public calls stay isolated, overload is bounded, a free slot serves the next request', async (t) => {
  const hold = Promise.withResolvers(),
    entered = Promise.withResolvers()
  let blocked = false
  const b = await backend(t, {
    async beforeRequest() {
      if (blocked) {
        entered.resolve()
        await hold.promise
      }
    },
  })
  const app = await b.open('hybrid', { maxConcurrent: 1 })
  const post = (server, i) =>
    fetch(server.url + (i ? '/en/current' : '/current'), {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ copies: expected.print[i].copies, inks: 2 }),
    })
  blocked = true
  try {
    const first = post(app, 0)
    await entered.promise
    const busy = await post(app, 1)
    assert.equal(busy.status, 429)
    assert.match(busy.headers.get('cache-control'), /no-store/)
    assert.ok(busy.headers.get('retry-after'))
    assert.equal(b.service.calls.length, 4)
    assert.equal((await fetch(app.url + '/print/')).status, 200)
    hold.resolve()
    const res = await first
    assert.deepEqual((await res.json()).rows, [expected.print[0]])
  } finally {
    blocked = false
    hold.resolve()
  }
  assert.deepEqual((await (await post(app, 1)).json()).rows, [expected.print[1]])
  const normal = await b.open('request')
  const results = await Promise.all(
    Array.from({ length: 24 }, (_, i) => post(normal, i % 2).then((r) => r.json())),
  )
  for (const [i, doc] of results.entries()) {
    assert.equal(doc.lang, i % 2 ? 'en' : 'ko')
    assert.deepEqual(doc.rows, [expected.print[i % 2]])
  }
  assert.equal(b.service.calls.length, 29)
  assert.equal(b.service.drafts(), 0)
})

test('the compiler describes the authoring boundary without loading the publication or any service', async (t) => {
  const env = { ...process.env, KKWARI_PUBLIC_ENDPOINT: 'not-a-service', KKWARI_PUBLIC_TOKEN: 'private' }
  const run = async (...args) =>
    JSON.parse((await cli('./kkwari', ['docs', 'describe', ...args], { env })).stdout)
  const all = await run()
  assert.equal(all.protocol, 'relay.document/1')
  assert.deepEqual(all.page.properties.lang.enum, ['ko', 'en'])
  assert.equal(all.site.additionalProperties, false)
  assert.equal(all.page.properties.questions.maxItems, 5)
  assert.deepEqual(Object.keys(all.reads).sort(), ['press.estimate', 'workshop.read'])
  assert.deepEqual((await run('page')).schema, all.page)
  const desc = await run('press.estimate')
  assert.deepEqual(desc.schema, all.reads['press.estimate'])
  const props = desc.schema.properties
  assert.equal(props.inputs.items.properties.copies.type, 'integer')
  assert.deepEqual(props.fields.items.enum, Object.keys(expected.print[0]))
  assert.equal(props.contract.minimum, 4)
  assert.equal(props.contract.maximum, 4)
  assert.equal(props.inputs.uniqueItems, true)
  assert.equal(JSON.stringify(all).includes('vendorId'), false)
  await assert.rejects(run('press.save'), (e) => JSON.parse(e.stdout).error.code === 'UNKNOWN_SCHEMA')
  const folder = scratch(t)
  edit(folder)('reads/estimates', (d) => (d.inputs[0].inks = false))
  const p = await cli(join(process.cwd(), 'target/release/kkwari-publication'), ['--describe'], {
    cwd: folder,
    env,
  })
  assert.deepEqual(JSON.parse(p.stdout).description.page, all.page)
})

test('overlapping declarations share only validated facts within one collection, each projection is closed', async (t) => {
  const dir = scratch(t),
    change = edit(dir)
  const duplicate = JSON.parse(read('publication/reads/estimates.json'))
  duplicate.inputs = duplicate.inputs.slice(0, 1)
  duplicate.fields = ['copies', 'totalKrw']
  change('reads/summary', JSON.stringify(duplicate))
  const extra = JSON.parse(read('publication/pages/print.json'))
  Object.assign(extra, { title: '간단한 예시', path: '/short/', read: 'summary', translations: [] })
  change('pages/short', JSON.stringify(extra))
  change('pages/home', (d) => d.links.push('short'))
  const b = await backend(t, { plan: compilePlan(dir) })
  const snapshot = await site(b.plan, b.source, { origin })
  assert.equal(b.service.calls.length, 3)
  const short = await snapshot.get('short')
  assert.deepEqual(short.rows, [{ copies: 101, totalKrw: 19060 }])
  assert.deepEqual((await snapshot.get('print')).rows, expected.print)
  assert.doesNotMatch(snapshot.files.get('/short/').toString(), /impressions|인쇄 횟수|vendorId/)
  assert.equal((await b.source.collect(['summary'])).summary[0].totalKrw, 19060)
  assert.equal(b.service.calls.length, 4)
})
