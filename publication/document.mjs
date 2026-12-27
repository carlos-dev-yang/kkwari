// A renderer receives this immutable value only. No host, credentials,
// transitions, commands or data selectors are part of the public contract.
import { digest, freeze, originOf } from './core.mjs'
import { checkDocument } from './wire.mjs'
export const protocol = 'relay.document/1'

export function dependencies(plan, id) {
  const page = plan.pages[id]
  const dynamicLinks = page.links
    .map((key) => plan.pages[key].read)
    .filter((key) => key && plan.reads[key].heading)
  return [...new Set([...(page.read ? [page.read] : []), ...dynamicLinks])]
}

function seal(model) {
  const doc = { ...model, revision: digest(JSON.stringify(model)) }
  checkDocument(doc)
  return freeze(doc)
}
function title(plan, page, data) {
  const heading = page.read && plan.reads[page.read].heading
  return heading ? data[page.read][0][heading] : page.title
}
function columns(read, lang) {
  return read ? read.columns.map(({ name, unit, labels }) => ({ name, unit, label: labels[lang] })) : []
}

export function documentFor(plan, id, data, { origin, image, demo }) {
  const base = originOf(origin)
  const page = plan.pages[id],
    { lang, summary, paragraphs } = page
  const read = page.read && plan.reads[page.read]
  const links = page.links.map((key) => {
    const dest = plan.pages[key]
    return { url: base + dest.path, title: title(plan, dest, data) }
  })
  const translations = page.translations.map((key) => ({
    lang: plan.pages[key].lang,
    url: base + plan.pages[key].path,
  }))
  return seal({
    protocol,
    kind: 'page',
    url: base + page.path,
    lang,
    title: title(plan, page, data),
    summary,
    paragraphs,
    links,
    translations,
    demo,
    image: { ...image, url: base + image.url, alt: plan.site.imageAlt[lang] },
    columns: columns(read, lang),
    rows: read ? data[page.read] : [],
  })
}

// The form pins the result descriptor. Fresh prices change only the rows.
export function resultDescriptor(doc, action) {
  const ko = doc.lang === 'ko'
  return {
    protocol,
    kind: 'result',
    url: new URL(action, doc.url).href,
    lang: doc.lang,
    title: ko ? '현재 인쇄 견적' : 'Current print estimate',
    summary: ko
      ? '조회 시점에 계산한 금액입니다. 주문이나 저장은 이루어지지 않았습니다.'
      : 'This estimate uses current prices. Nothing has been ordered or saved.',
    paragraphs: [],
    links: [{ url: doc.url, title: doc.title }],
    translations: [],
    demo: doc.demo,
    columns: doc.columns,
  }
}

export function resultFor(doc, rows, action) {
  return seal({ ...resultDescriptor(doc, action), rows })
}
