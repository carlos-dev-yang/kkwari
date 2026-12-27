import { display, notice, textBody } from './format.mjs'
export function escape(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}
const scriptJSON = (value) =>
  JSON.stringify(value).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e').replaceAll('&', '\\u0026')
const path = (url) => new URL(url).pathname
const language = { ko: '한국어', en: 'English' }

function metadata(doc) {
  if (doc.kind === 'result') return '<meta name="robots" content="noindex">'
  const { title, summary, url, lang, image } = doc
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    url,
    inLanguage: lang,
    name: title,
    description: summary,
    image: image.url,
    text: textBody(doc),
    relatedLink: doc.links.map((link) => link.url),
  }
  const og = {
    type: 'website',
    url,
    title,
    description: summary,
    locale: lang === 'ko' ? 'ko_KR' : 'en_US',
    image: image.url,
    'image:width': image.width,
    'image:height': image.height,
    'image:alt': image.alt,
  }
  const locales = doc.translations.length ? [{ lang, url }, ...doc.translations] : []
  return `<link rel="canonical" href="${escape(url)}">
  ${locales.map((t) => `<link rel="alternate" hreflang="${t.lang}" href="${escape(t.url)}">`).join('\n  ')}
  ${Object.entries(og)
    .map(([key, value]) => `<meta property="og:${key}" content="${escape(value)}">`)
    .join('\n  ')}
  <meta name="twitter:card" content="summary_large_image">
  <link rel="alternate" type="application/json" href="${path(url)}document.json?v=${doc.revision}">
  <link rel="alternate" type="text/plain" href="${path(url)}document.txt?v=${doc.revision}">
  <link rel="alternate" type="text/markdown" href="${path(url)}index.md?v=${doc.revision}">
  <link rel="describedby" type="text/plain" href="/llms.txt">
  <link rel="describedby" type="application/ai-catalog+json" href="/.well-known/ai-catalog.json">
  <link rel="describedby" type="application/schema+json" href="/schema/document-v1.json">
  <script type="application/ld+json">${scriptJSON(schema)}</script>`
}

function cell(lang, unit, raw) {
  const shown = escape(display(lang, unit, raw))
  if (unit === 'time') return `<time datetime="${escape(raw)}">${shown}</time>`
  if (unit === 'text') return shown
  return `<data value="${raw}">${shown}</data>`
}
function facts(doc) {
  if (!doc.rows.length) return ''
  const ko = doc.lang === 'ko'
  const rows = doc.rows.map(
    (row, i) => `<div class="record" data-row="${i}">
  ${doc.rows.length > 1 ? `<h3>${ko ? '예시' : 'Example'} ${String(i + 1).padStart(2, '0')}</h3>` : ''}
  <dl>${doc.columns
    .map(
      ({ name, label, unit }) => `
    <div data-field="${name}"><dt>${escape(label)}</dt><dd>${cell(doc.lang, unit, row[name])}</dd></div>`,
    )
    .join('')}
  </dl></div>`,
  )
  return `<section class="facts"><h2>${ko ? '세부 내역' : 'Details'}</h2><div class="records">${rows.join('')}</div></section>`
}

function form(doc, live) {
  const ko = doc.lang === 'ko'
  return `<section class="live"><h2>${ko ? '현재 견적 조회' : 'Check current prices'}</h2>
  <form action="${live.path}" method="post" data-current="${live.descriptor}" data-estimate="${ko ? '인쇄 부수와 잉크 색 수로 현재 견적을 조회합니다. 주문하거나 저장하지 않습니다.' : 'Check a current estimate for a print quantity and number of inks. Nothing is ordered or saved.'}">
  ${['copies', 'inks']
    .map(
      (key) => `<label>${escape(doc.columns.find((c) => c.name === key).label)}
    <input name="${key}" type="number" required min="${live.fields[key].minimum}" max="${live.fields[key].maximum}" value="${doc.rows.at(-1)[key]}" inputmode="numeric"></label>`,
    )
    .join('')}
    <button type="submit">${ko ? '견적 확인' : 'Get estimate'} <svg width="16" height="16" aria-hidden="true" viewBox="0 0 16 16"><path d="M3 13 13 3M4 3h9v9" fill="none" stroke="currentColor" stroke-width="1.8"/></svg></button>
  </form>
  <div role="status" aria-live="polite" aria-atomic="true" id="current-result"></div>
  </section>`
}

export function html(doc, { assets, live }) {
  const { title, summary, lang, url, image } = doc
  const ko = lang === 'ko',
    home = assets.homes[lang] ?? '/'
  const extra = doc.translations
    .map((t) => `<a lang="${t.lang}" hreflang="${t.lang}" href="${path(t.url)}">${language[t.lang]}</a>`)
    .join('')
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escape(title)}</title>
  <meta name="description" content="${escape(summary)}">
  <meta name="relay-revision" content="${doc.revision}">
  <link rel="icon" href="${assets.icon}">
  <link rel="stylesheet" href="${assets.style}">
  ${metadata(doc)}
  ${live ? `<script type="module" src="${assets.client}"></script>` : ''}
</head>
<body>
  <a class="skip" href="#content">${ko ? '본문 바로가기' : 'Skip to content'}</a>
  <header><a class="brand" href="${home}"><img width="32" height="32" src="${assets.icon}" alt="">kkwari</a>
    <span lang="en" class="section-name">Print Studio</span>${extra}</header>
  <main id="content">
    <div class="intro">
      <div><h1>${escape(title)}</h1><p class="lead">${escape(summary)}</p></div>
      ${image ? `<img class="print" src="${path(image.url)}" srcset="${assets.small} 720w, ${path(image.url)} 1280w" sizes="(max-width: 680px) 92vw, 450px" width="${image.width}" height="${image.height}" alt="${escape(image.alt)}" fetchpriority="high">` : ''}
    </div>
    ${doc.paragraphs.map((p) => `<p class="copy">${escape(p)}</p>`).join('\n    ')}
    ${facts(doc)}
    ${live ? form(doc, live) : ''}
    ${doc.links.length ? `<nav aria-label="${ko ? '관련 문서' : 'Related pages'}">${doc.links.map((link) => `<a href="${path(link.url)}">${escape(link.title)} <svg width="18" height="18" aria-hidden="true" viewBox="0 0 18 18"><path d="M1 9h15M10 3l6 6-6 6" fill="none" stroke="currentColor" stroke-width="1.8"/></svg></a>`).join('')}</nav>` : ''}
  </main>
  <footer>${doc.demo ? `<p>${escape(notice(doc))}</p>` : ''}
    ${
      doc.kind === 'page'
        ? `<a type="application/json" href="${path(url)}document.json?v=${doc.revision}">JSON</a>
    <a type="text/plain" href="${path(url)}document.txt?v=${doc.revision}">${ko ? '텍스트' : 'Plain text'}</a>`
        : ''
    }
  </footer>
</body>
</html>
`.replace(/[ \t]+$/gm, '')
}
