import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { DatabaseSync } from 'node:sqlite'
import { backend, expected } from './publication/harness.mjs'
import { listen } from '../publication/http.mjs'
import { site } from '../publication/site.mjs'
import { openDocument, readDocument } from '../adapters/document.mjs'

test('a pinned read and the two framework bindings cannot combine revisions', async (t) => {
  const b = await backend(t)
  const app = await listen((origin) => site(b.plan, b.source, { mode: 'request', origin }))
  t.after(app.close)
  const canonical = app.url + '/print/'
  const store = await openDocument(canonical)
  t.after(store.close)
  const first = store.getSnapshot()
  assert.equal(store.getServerSnapshot(), first)
  assert.ok(Object.isFrozen(first.rows[0]))
  assert.deepEqual(first.rows, expected.print)
  assert.equal('dispatch' in store, false)
  let events = 0
  const stop = store.subscribe(() => events++)
  assert.equal(await store.refresh(), first)
  assert.equal(events, 0)
  const pinned = await openDocument(canonical, { revision: first.revision })
  t.after(pinned.close)
  const db = new DatabaseSync(b.file)
  db.prepare('update offers set unitKrw=? where vendorId=?').run(
    expected.changed.unitKrw,
    expected.changed.vendor,
  )
  db.close()
  const before = b.service.calls.length
  const [a, c] = await Promise.all([store.refresh(), store.refresh()])
  assert.equal(a, c)
  assert.equal(b.service.calls.length, before + 2)
  assert.equal(a, store.getSnapshot())
  assert.equal(store.getServerSnapshot(), first)
  assert.deepEqual(
    a.rows.map((r) => r.totalKrw),
    expected.changed.totals,
  )
  assert.equal(events, 1)
  await assert.rejects(pinned.refresh(), { code: 'REVISION_CHANGED' })
  assert.deepEqual(pinned.getSnapshot(), first)
  stop()
  await b.stop()
  await assert.rejects(store.refresh(), { code: 'READ_UNAVAILABLE' })
  assert.equal(store.getSnapshot(), a)
  assert.equal(events, 1)
  store.close()
  await assert.rejects(store.refresh(), { code: 'CLOSED' })
})

test('a reader rejects stale headers, altered bytes, a wrong origin and redirects, and aborts unfinished reads', async (t) => {
  let produce
  const server = createServer((req, res) => {
    assert.equal(req.headers.cookie, undefined)
    assert.equal(req.headers.authorization, undefined)
    assert.equal(req.headers.accept, 'application/json')
    assert.equal(req.url, '/print/document.json')
    res.setHeader('Content-Type', 'application/json')
    produce(res)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const origin = 'http://127.0.0.1:' + server.address().port
  const url = origin + '/print/'
  const { plan, source } = await backend(t)
  const published = await site(plan, source, { origin })
  const good = published.files.get('/print/document.json')
  const other = published.files.get('/en/print/document.json')
  for (const input of [
    'http://remote.example/print/',
    url + '?a=1',
    url + '#section',
    origin + '/print',
    url + 'document.json',
  ]) {
    await assert.rejects(readDocument(input), { code: 'INVALID_URL' })
  }
  await assert.rejects(readDocument(url, { revision: 'latest' }), { code: 'INVALID_REVISION' })
  produce = (res) => res.end(good)
  const view = await openDocument(url)
  const first = view.getSnapshot()
  for (const send of [
    (res) => res.end(other),
    (res) => res.end(good.toString().replace('19060', '19061')),
    (res) => res.end(good.toString().replace('{"protocol"', '{"protocol":1,"protocol"')),
    (res) => {
      res.setHeader('Relay-Revision', '0'.repeat(64))
      res.end(good)
    },
    (res) => {
      res.setHeader('Content-Type', 'text/plain')
      res.end(good)
    },
    (res) => {
      res.writeHead(302, { location: '/en/print/' })
      res.end()
    },
    (res) => res.end('{"incomplete"'),
  ]) {
    produce = send
    await assert.rejects(view.refresh())
    assert.equal(view.getSnapshot(), first)
  }
  const { promise, resolve } = Promise.withResolvers()
  produce = resolve
  const pending = view.refresh()
  const res = await promise
  view.close()
  res.end(good)
  await assert.rejects(pending)
  assert.equal(view.getSnapshot(), first)
})

test('an up-to-date digest cannot authorize a malformed public document', async (t) => {
  const { revised } = await import('./publication/vendor.mjs')
  let next
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json', 'relay-revision': next.revision })
    res.end(next.body)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const origin = 'http://127.0.0.1:' + server.address().port
  const { plan, source } = await backend(t)
  const snapshot = await site(plan, source, { origin })
  for (const route of ['/', '/en/', '/print/', '/en/print/', '/workshops/poster/']) {
    const good = JSON.parse(snapshot.files.get(route + 'document.json'))
    next = revised(good, () => {})
    const store = await openDocument(good.url)
    const first = store.getSnapshot()
    assert.deepEqual(first, good)
    let events = 0
    store.subscribe(() => events++)
    const cases = [
      ['$.demo', (d) => (d.demo = 'false')],
      ['$.rows', (d) => delete d.rows],
      ['$.rows', (d) => (d.rows = {})],
      ['$.lang', (d) => (d.lang = 'bad')],
      ['$.image', (d) => delete d.image],
      ['$.image.width', (d) => (d.image.width = '100')],
      ['$.image.url', (d) => (d.image.url = 'javascript:void(0)')],
      ['$.title', (d) => (d.title = false)],
      ['$.links[0].url', (d) => (d.links[0].url = 'data:text/plain,x')],
      ['$.paragraphs[0]', (d) => (d.paragraphs = [null])],
      ['$.translations[0].lang', (d) => (d.translations = [{ lang: 42, url: d.url }])],
      ['$', (d) => (d.actions = [])],
    ]
    if (good.rows.length)
      cases.push(
        ['$.columns[1].name', (d) => (d.columns[1].name = d.columns[0].name)],
        ['$.columns[0].unit', (d) => (d.columns[0].unit = 'other')],
        ['$.columns[0].label', (d) => (d.columns[0].label = '')],
        ['$.rows[0]', (d) => (d.rows[0].extra = 42)],
        ['$.rows[0]', (d) => delete d.rows[0][d.columns[0].name]],
        ['$.rows[0]', (d) => (d.rows[0] = null)],
      )
    if (route.endsWith('/print/'))
      for (const invalid of ['19060', true, false, null, -1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
        cases.push(['$.rows[0].totalKrw', (d) => (d.rows[0].totalKrw = invalid)])
      }
    if (route === '/workshops/poster/')
      cases.push(
        ['$.rows[0].title', (d) => (d.rows[0].title = 120)],
        ['$.rows[0].startsAt', (d) => (d.rows[0].startsAt = '2027-02-30T14:00:00+09:00')],
        ['$.rows[0].endsAt', (d) => (d.rows[0].endsAt = d.rows[0].startsAt)],
      )
    for (const [at, mutate] of cases) {
      next = revised(good, mutate)
      assert.notEqual(next.revision, first.revision)
      await assert.rejects(
        store.refresh(),
        (e) => {
          assert.equal(e.diagnostic?.path, at)
          return true
        },
        route + ' ' + at,
      )
      assert.equal(store.getSnapshot(), first)
      assert.equal(events, 0)
    }
    next = revised(good, (d) => (d.summary += '.'))
    assert.notEqual(await store.refresh(), first)
    assert.equal(events, 1)
    store.close()
  }
})
