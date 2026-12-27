// Parse final bytes with independent libraries. No imports of a formatter,
// adapter, price rule, public policy, compiler or HTML template.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { HtmlValidate } from 'html-validate'
import { parse } from 'parse5'
import Ajv from 'ajv'
import schema from '../../publication/document-v1.schema.json' with { type: 'json' }
import expected from './expect.json' with { type: 'json' }

const valid = new Ajv().compile(schema)
const validator = new HtmlValidate({ extends: ['html-validate:recommended'] })
const attr = (node, k) => node.attrs?.find((a) => a.name === k)?.value
const text = (node) => (node.nodeName === '#text' ? node.value : node.childNodes.map(text).join(''))
function all(node, name, key, value) {
  const matches = node.tagName === name && (!key || attr(node, key) === value)
  return [...(matches ? [node] : []), ...(node.childNodes ?? []).flatMap((n) => all(n, name, key, value))]
}
function only(node, name, key, value) {
  const matches = all(node, name, key, value)
  assert.equal(matches.length, 1, [name, key, value].join(' '))
  return matches[0]
}
const list = (nodes, field) => nodes.map((n) => attr(n, field))
const times = {
  '2027-03-20T14:00:00+09:00': '2027년 3월 20일 14:00 KST',
  '2027-03-20T16:00:00+09:00': '2027년 3월 20일 16:00 KST',
}
const ko = { copy: '부', colour: '도', sheet: '장', impression: '회', pack: '팩', KRW: '원' }
export async function inspect(html, doc, plain, expectedRows) {
  assert.equal(valid(doc), true, JSON.stringify(valid.errors))
  const { revision, ...payload } = doc
  assert.equal(createHash('sha256').update(JSON.stringify(payload)).digest('hex'), revision)
  const report = await validator.validateString(html)
  assert.ok(report.valid, JSON.stringify(report.results.flatMap((r) => r.messages)))
  const page = parse(html)
  const one = (...args) => only(page, ...args)
  const meta = (key, kind = 'name') => attr(one('meta', kind, key), 'content')
  assert.equal(meta('relay-revision'), doc.revision)
  assert.equal(attr(one('html'), 'lang'), doc.lang)
  assert.equal(text(one('title')), doc.title)
  assert.equal(text(one('h1')), doc.title)
  assert.equal(text(one('p', 'class', 'lead')), doc.summary)
  assert.equal(meta('description'), doc.summary)
  assert.deepEqual(all(page, 'p', 'class', 'copy').map(text), doc.paragraphs)
  assert.deepEqual(doc.rows, expectedRows)
  assert.deepEqual(
    doc.rows.length ? Object.keys(expectedRows[0]) : [],
    doc.columns.map((c) => c.name),
  )
  const path = new URL(doc.url).pathname
  let ld
  if (doc.kind === 'page') {
    assert.equal(doc.title, expected.titles[path])
    const canonical = attr(one('link', 'rel', 'canonical'), 'href')
    assert.equal(canonical, doc.url)
    ld = JSON.parse(text(one('script', 'type', 'application/ld+json')))
    assert.equal(ld['@context'], 'https://schema.org')
    assert.equal(ld['@type'], 'WebPage')
    for (const [prop, key, v] of [
      ['title', 'name', doc.title],
      ['description', 'description', doc.summary],
      ['url', 'url', doc.url],
      ['image', 'image', doc.image.url],
    ]) {
      assert.equal(meta('og:' + prop, 'property'), v)
      assert.equal(ld[key], v)
    }
    assert.equal(ld.inLanguage, doc.lang)
    assert.deepEqual(
      ld.relatedLink,
      doc.links.map((l) => l.url),
    )
    assert.equal(meta('og:image:alt', 'property'), doc.image.alt)
    const image = one('img', 'class', 'print')
    assert.equal(attr(image, 'alt'), doc.image.alt)
    assert.equal(new URL(attr(image, 'src'), doc.url).href, doc.image.url)
    const alternates = all(page, 'link', 'rel', 'alternate')
    for (const [type, file] of [
      ['application/json', 'document.json'],
      ['text/plain', 'document.txt'],
      ['text/markdown', 'index.md'],
    ]) {
      assert.deepEqual(
        list(
          alternates.filter((a) => attr(a, 'type') === type),
          'href',
        ),
        [path + file + '?v=' + revision],
      )
    }
    assert.deepEqual(
      alternates
        .filter((a) => attr(a, 'hreflang'))
        .map((a) => ({ lang: attr(a, 'hreflang'), url: attr(a, 'href') })),
      doc.translations.length ? [{ lang: doc.lang, url: doc.url }, ...doc.translations] : [],
    )
    const anchors = list(all(page, 'a'), 'href')
    for (const link of [...doc.links, ...doc.translations])
      assert.ok(anchors.includes(new URL(link.url).pathname), link.url)
    for (const literal of [
      doc.title,
      doc.url,
      doc.revision,
      doc.summary,
      ...doc.paragraphs,
      ...doc.links.map((l) => l.title),
    ])
      assert.ok(plain.includes(literal), literal)
  } else {
    assert.equal(meta('robots'), 'noindex')
    assert.equal(all(page, 'link', 'rel', 'canonical').length, 0)
    assert.equal(all(page, 'script').length, 0)
  }
  const records = all(page, 'div', 'class', 'record')
  assert.equal(records.length, doc.rows.length)
  for (const [i, record] of records.entries()) {
    assert.equal(all(record, 'dt').length, doc.columns.length)
    assert.equal(all(record, 'dd').length, doc.columns.length)
    for (const { name, unit, label } of doc.columns) {
      const field = only(record, 'div', 'data-field', name)
      const dd = only(field, 'dd'),
        raw = expectedRows[i][name]
      assert.equal(text(only(field, 'dt')), label)
      let expectedValue = raw
      if (typeof raw === 'number') {
        assert.equal(attr(only(dd, 'data'), 'value'), String(raw))
        const suffix = doc.lang === 'ko' ? ko[unit] : unit === 'KRW' ? ' KRW' : ''
        expectedValue = String(raw).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + suffix
      } else if (unit === 'time') {
        assert.equal(attr(only(dd, 'time'), 'datetime'), raw)
        expectedValue = times[raw]
      }
      assert.equal(text(dd), expectedValue)
      if (ld) {
        assert.ok(ld.text.includes(label + ' ' + expectedValue))
        assert.ok(plain.includes(label + ' ' + expectedValue))
      }
    }
  }
  return { path, fields: doc.rows.length * doc.columns.length }
}
