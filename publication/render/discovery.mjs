// Optional discovery surfaces. Derive all public titles, descriptions,
// values and versioned links from the same immutable documents.
import { display, notice } from './format.mjs'
const inline = (value) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replace(/[\\`*_[\]#!|~]/g, '\\$&')
const pin = (doc, file) => doc.url + file + '?v=' + doc.revision

export function markdown(doc) {
  const lines = ['# ' + inline(doc.title), '', '> ' + inline(doc.summary), '']
  for (const p of doc.paragraphs) lines.push(inline(p), '')
  for (const [i, row] of doc.rows.entries()) {
    lines.push(
      '## ' + (doc.lang === 'ko' ? '세부 내역' : 'Details') + (doc.rows.length > 1 ? ' ' + (i + 1) : ''),
      '',
    )
    for (const { name, label, unit } of doc.columns)
      lines.push('- ' + inline(label) + ' ' + inline(display(doc.lang, unit, row[name])))
    lines.push('')
  }
  if (doc.demo) lines.push(inline(notice(doc)), '')
  for (const { title, url } of doc.links) lines.push('- [' + inline(title) + '](' + url + ')')
  lines.push('', '[HTML](' + doc.url + ') · [JSON](' + pin(doc, 'document.json') + ')', '')
  return lines.join('\n')
}
export const indexes = ['/llms.txt', '/.well-known/ai-catalog.json', '/.well-known/ard.json']
export function discovery(plan, documents) {
  const home = documents.get(plan.site.home)
  const lines = ['# ' + inline(home.title), '', '> ' + inline(home.summary), '']
  if (home.demo) lines.push(inline(notice(home)), '')
  const entries = []
  for (const lang of ['ko', 'en']) {
    const links = []
    for (const [id, doc] of documents) {
      if (doc.lang !== lang) continue
      const host = new URL(doc.url).hostname
      const questions = plan.pages[id].questions
      entries.push({
        identifier: host.startsWith('[') ? doc.url : 'urn:air:' + host + ':documents/' + id,
        type: 'application/json',
        url: pin(doc, 'document.json'),
        displayName: doc.title,
        description: doc.summary,
        ...(questions ? { representativeQueries: questions } : {}),
      })
      links.push('- [' + inline(doc.title) + '](' + pin(doc, 'index.md') + ') — ' + inline(doc.summary))
    }
    if (links.length) lines.push(lang === 'ko' ? '## 한국어' : '## English', '', ...links, '')
  }
  const catalog = Buffer.from(JSON.stringify({ specVersion: '1.0', entries }) + '\n')
  return new Map([
    [indexes[0], Buffer.from(lines.join('\n'))],
    [indexes[1], catalog],
    [indexes[2], catalog],
  ])
}
