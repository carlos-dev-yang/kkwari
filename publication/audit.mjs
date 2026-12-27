// Verify the rendered bytes before switching releases. This checks projections
// against the frozen document. Independent business expectations live in tests.
import Ajv from 'ajv'
import { parse } from 'parse5'
import schema from './document-v1.schema.json' with { type: 'json' }
import { display, plainText, textBody } from './render/format.mjs'
import { fail } from './core.mjs'
import { markdown } from './render/discovery.mjs'
const valid = new Ajv().compile(schema)
const attr = (node, key) => node?.attrs?.find((a) => a.name === key)?.value
const content = (node) =>
  node.nodeName === '#text' ? node.value : (node.childNodes ?? []).map(content).join('')

export function audit(doc, files) {
  const page = new URL(doc.url).pathname
  const problem = (at) =>
    fail('REPRESENTATION_MISMATCH', page + '#' + at, 'published document ' + doc.revision)
  if (!valid(doc)) problem('schema' + valid.errors[0].instancePath)
  if (files.get(page + 'document.json')?.toString() !== JSON.stringify(doc) + '\n') problem('json')
  if (files.get(page + 'document.txt')?.toString() !== plainText(doc)) problem('text')
  if (files.get(page + 'index.md')?.toString() !== markdown(doc)) problem('markdown')
  if (!files.has(page)) problem('html')
  const nodes = []
  const visit = (node, hidden = false) => {
    const invisible = hidden || attr(node, 'hidden') !== undefined || attr(node, 'aria-hidden') === 'true'
    if (!invisible && node.tagName) nodes.push(node)
    for (const child of node.childNodes ?? []) visit(child, invisible)
  }
  visit(parse(files.get(page).toString(), { onParseError: () => problem('html') }))
  const tag = (name) => nodes.filter((n) => n.tagName === name)
  const one = (name, key, id) => {
    const elements = tag(name).filter((n) => !key || attr(n, key) === id)
    if (elements.length !== 1) problem(id ?? name)
    return elements[0]
  }
  const check = (name, actual, value) => {
    if (actual !== value) problem(name)
  }
  check('lang', attr(one('html'), 'lang'), doc.lang)
  check('title', content(one('title')), doc.title)
  check('h1', content(one('h1')), doc.title)
  check('summary', content(one('p', 'class', 'lead')), doc.summary)
  check(
    'paragraphs',
    JSON.stringify(
      tag('p')
        .filter((n) => attr(n, 'class') === 'copy')
        .map(content),
    ),
    JSON.stringify(doc.paragraphs),
  )
  check('canonical', attr(one('link', 'rel', 'canonical'), 'href'), doc.url)
  for (const [name, value] of Object.entries({
    description: doc.summary,
    'relay-revision': doc.revision,
    'og:title': doc.title,
    'og:description': doc.summary,
    'og:image': doc.image.url,
    'og:url': doc.url,
    'og:image:alt': doc.image.alt,
  }))
    check(name, attr(one('meta', name.startsWith('og:') ? 'property' : 'name', name), 'content'), value)
  for (const [type, filename] of [
    ['application/json', 'document.json'],
    ['text/plain', 'document.txt'],
    ['text/markdown', 'index.md'],
  ]) {
    const links = tag('link').filter((l) => attr(l, 'rel') === 'alternate' && attr(l, 'type') === type)
    check(filename + '.count', links.length, 1)
    check(filename, attr(links[0], 'href'), page + filename + '?v=' + doc.revision)
  }
  for (const link of [...doc.links, ...doc.translations]) {
    const href = new URL(link.url).pathname
    if (!tag('a').some((n) => attr(n, 'href') === href)) problem('link.' + href)
    if (link.lang) check('translation', attr(one('link', 'hreflang', link.lang), 'href'), link.url)
  }
  let ld
  try {
    ld = JSON.parse(content(one('script', 'type', 'application/ld+json')))
  } catch {
    problem('json-ld')
  }
  for (const [key, value] of Object.entries({
    name: doc.title,
    description: doc.summary,
    url: doc.url,
    inLanguage: doc.lang,
    image: doc.image.url,
    text: textBody(doc),
  }))
    check('json-ld.' + key, ld?.[key], value)
  const labels = tag('dt'),
    cells = tag('dd')
  const n = doc.rows.length * doc.columns.length
  check('labels', labels.length, n)
  check('values', cells.length, n)
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / doc.columns.length)
    const { label, name, unit } = doc.columns[i % doc.columns.length]
    const value = doc.rows[row][name],
      at = 'rows[' + row + '].' + name
    check(at + '.label', content(labels[i]), label)
    check(at, content(cells[i]), display(doc.lang, unit, value))
    if (unit !== 'text') {
      const field = unit === 'time' ? 'datetime' : 'value'
      check(at + '.raw', attr(cells[i].childNodes[0], field), String(value))
    }
  }
}
