// One editable set of words, ten standalone pages. No framework or client fetch.
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { examples } from './source/examples.mjs'
import icons from './source/graphics.json' with { type: 'json' }
import copy from './copy.json' with { type: 'json' }

export const pages = ['index', 'guide', 'reference', 'print-club', 'architecture']
const languages = ['ko', 'en']
const esc = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const join = parts => parts.join('\n')

// The translated text is plain text, with local links, inline code and emphasis.
// Always escape it, including strings inserted into HTML attributes.
function inline(text) {
  return esc(text).replace(/`([^`\n]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)]+)\)/g, (_, code, strong, link, url) => {
    if (code) return `<code>${code}</code>`
    if (strong) return `<strong>${strong}</strong>`
    if (!/^(?:[a-z-]+\.html(?:#[a-z-]+)?|#[a-z-]+)$/.test(url)) throw Error('Invalid local link ' + url)
    return `<a href="${url}">${link}</a>`
  })
}

function table({ columns, rows, label, caption }) {
  const title = caption ? `<caption>${esc(caption)}</caption>` : ''
  const row = values => {
    if (values.length !== columns.length) throw Error('Missing table cell in ' + (label ?? caption))
    const cells = values.map((value, i) => {
      const tag = i === 0 ? 'th' : 'td'
      return `<${tag}${i ? '' : ' scope="row"'} data-column="${esc(columns[i])}">${inline(value)}</${tag}>`
    })
    return `<tr>${cells.join('')}</tr>`
  }
  return `<table${label ? ` aria-label="${esc(label)}"` : ''}>${title}
    <thead><tr>${columns.map(c => `<th scope="col">${esc(c)}</th>`).join('')}</tr></thead>
    <tbody>${join(rows.map(row))}</tbody>
  </table>`
}

function renderer(lang, common) {
  const code = examples(lang, common.sample, esc)
  function copyButton({ copy: label, copied, snippet = 'install' }) {
    if (!label || !copied) throw Error('Missing copy label or confirmation for ' + snippet + ' in ' + lang)
    return `<button type="button" class="copy-button" aria-label="${esc(label)}" data-copied="${esc(copied)}" hidden>${icons.copy}${icons.done}</button>`
  }
  function example(key) {
    if (!Object.hasOwn(code, key)) throw Error('Unknown example ' + key)
    return `<code data-example="${esc(key)}">${esc(code[key]).replaceAll('&quot;', '"')}</code>`
  }
  function block(b) {
    if (typeof b === 'string') return `<p>${inline(b)}</p>`
    if (b.example) return `<p>${example(b.example)}</p>`
    if (b.heading) return `<h3${b.id ? ` id="${esc(b.id)}" tabindex="-1"` : ''}>${esc(b.heading)}</h3>`
    if (b.terms) return `<dl>${join(b.terms.map(([name, ...body]) =>
      `<dt>${typeof name === 'string' ? inline(name) : example(name.example)}</dt><dd>${body.map(block).join('')}</dd>`))}</dl>`
    if (b.items || b.steps) {
      const list = b.items ? 'ul' : 'ol'
      return `<${list}>${join((b.items ?? b.steps).map(item =>
        `<li>${typeof item === 'string' ? inline(item) : inline(item.text) + example(item.example)}</li>`))}</${list}>`
    }
    if (b.columns) return table(b)
    if (b.tables) return `<div class="measurements">${join(b.tables.map(table))}</div>`
    if (b.bundle && ['package','club'].includes(b.bundle)) return `<!-- optional:${b.bundle} -->`
    if (b.snippet) return `<div class="snippet">
      <div class="snippet-bar"><span>${esc(b.label)}</span>${copyButton(b)}</div>
      <pre>${example(b.snippet)}</pre>
    </div>`
    throw Error('Unknown block ' + JSON.stringify(b))
  }

  function home(p) {
    const asset = lang === 'ko' ? '../assets/' : 'assets/'
    const command = code.install.split('\n')[0]
    const lines = p.heading.map((line, i) => `<span>${i === p.heading.length - 1 ? `<em>${esc(line)}</em>` : esc(line)}</span>`)
    return `<main id="main" tabindex="-1">
    <section class="hero" aria-labelledby="intro">
      <div class="pitch">
        <h1 id="intro">${lines.join(' ')}</h1>
        <p class="lead">${inline(p.lead)}</p>
        <p class="install-note">${inline(p.local)}</p>
        <div class="install-command">
          <code data-example="install">${esc(command).replace(/\.\/[^ ]+$/, '<span>$&</span>')}</code>
          ${copyButton(p)}
        </div>
        <div class="actions">
          <a class="primary" href="guide.html">${esc(p.start)}${icons.arrow}</a>
          <span><a href="reference.html#tools">${esc(p.tools)}</a></span>
        </div>
        <!-- optional:package -->
      </div>
      <figure class="specimen">
        <div class="plate">
          <img src="${asset}physalis.webp" width="1254" height="1254" fetchpriority="high" alt="${esc(p.alt)}">
          ${icons.lines}
          <div class="label input"><b>${esc(p.view)}</b><span>${esc(p.input)}</span></div>
          <div class="label rule"><b>${esc(p.engine)}</b><span>${esc(p.rule)}</span></div>
        </div>
        <figcaption>
          <span>${esc(p.event)} ${icons.arrow} <code>${esc(p.action)}</code></span>
          <a href="reference.html#bot">${esc(p.script)}</a>
        </figcaption>
      </figure>
    </section>
    <section class="comparison" aria-labelledby="outcomes">
      <div>
        <h2 id="outcomes">${esc(p.limit)}</h2>
        <p>${inline(p.trial)}</p>
        <a class="text-link" href="guide.html#compare">${esc(p.check)}${icons.arrow}</a>
      </div>
      ${table(p.cases)}
    </section>
    <section class="comparison" aria-labelledby="research">
      <div>
        <h2 id="research">${esc(p.research)}</h2>
        <p>${inline(p.why)}</p>
        <a class="text-link" href="reference.html#mcp">${esc(p.mcp)}${icons.arrow}</a>
      </div>
      <div>
        <p>${inline(p.finding)}</p>
        <a class="text-link" href="architecture.html">${esc(p.background)}${icons.arrow}</a>
      </div>
    </section>
  </main>`
  }

  function manual(p) {
    const sections = Object.entries(p.sections)
    const links = sections.map(([id, [title]]) => `<li><a href="#${esc(id)}">${esc(title)}</a></li>`)
    const next = style => `<a class="${style}" href="${esc(p.nextPage)}.html">${esc(p.next)}${icons.arrow}</a>`
    return `<main id="main" tabindex="-1" class="manual">
    <nav class="contents" aria-label="${esc(common.contents)}">
      <details open>
        <summary>${esc(common.contents)}${icons.down}</summary>
        <div>
          <p aria-hidden="true">${esc(common.contents)}</p>
          <ul>${join(links)}</ul>
          ${next('next-link')}
        </div>
      </details>
    </nav>
    <article>
      <h1>${esc(p.heading)}</h1>
      <p class="lead">${inline(p.lead)}</p>
      ${join(sections.map(([id, [title, ...body]]) => `<section>
        <h2 id="${esc(id)}" tabindex="-1">${esc(title)}</h2>
        ${join(body.map(block))}
      </section>`))}
      <div class="continue">${next('text-link')}</div>
    </article>
  </main>`
  }
  return { home, manual }
}

function checkWords(value, key) {
  if (typeof value === 'string' && value.trim()) return
  if (!value || typeof value !== 'object' || !Object.keys(value).length) throw Error('Missing text at ' + key)
  for (const [field, next] of Object.entries(value)) checkWords(next, key + '.' + field)
}

function sameKeys(ko, en, at) {
  const missing = [...new Set([...Object.keys(ko), ...Object.keys(en)])].filter(k => !Object.hasOwn(ko, k) || !Object.hasOwn(en, k))
  if (missing.length) throw Error('Missing translation at ' + at + '.' + missing.join(', '))
}

export function renderAll(data = copy) {
  checkWords(data, 'copy')
  for (const path of ['common', ...pages]) {
    const { ko, en } = data[path]
    sameKeys(ko, en, path)
    if (path === 'common') {
      for (const name of ['nav', 'downloads', 'sample'])
        sameKeys(ko[name], en[name], path + '.' + name)
    } else if (path !== 'index') {
      sameKeys(ko.sections, en.sections, path + '.sections')
    }
  }
  const result = {}
  for (const lang of languages) {
    const ko = lang === 'ko'
    const other = ko ? 'en' : 'ko'
    const common = data.common[lang]
    if (common.downloads.link.split('{file}').length !== 2)
      throw Error('Expected {file} once at common.' + lang + '.downloads.link')
    if (!Array.isArray(data.index[lang].heading)) throw Error('Expected lines at index.' + lang + '.heading')
    const { home, manual } = renderer(lang, common)
    const assets = ko ? '../assets/' : 'assets/'
    for (const id of pages) {
      const p = data[id][lang]
      if (id !== 'index' && !pages.includes(p.nextPage)) throw Error('Unknown nextPage at ' + id + '.' + lang)
      const file = id + '.html'
      const alternate = (ko ? '../' : 'ko/') + file
      const nav = pages.map(page =>
        `<a href="${page}.html"${page === id ? ' aria-current="page"' : ''}>${esc(common.nav[page])}</a>`)
      result[(ko ? 'ko/' : '') + file] = `<!doctype html>
<!-- Edit copy.json, then run node docs/site/render.mjs -->
<html lang="${lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <meta name="robots" content="noindex,nofollow">
  <meta name="description" content="${esc(p.description)}">
  <title>${esc(p.title)}</title>
  <link rel="alternate" hreflang="${other}" href="${alternate}">
  <link rel="icon" href="${icons.favicon}">
  <link rel="stylesheet" href="${assets}site.css">
  <script src="${assets}site.js" defer></script>
</head>
<body>
  <a class="skip" href="#main">${esc(common.skip)}</a>
  <header class="masthead">
    <a class="brand" href="index.html" aria-label="${esc(common.home)}">${icons.brand}</a>
    <nav aria-label="${esc(common.navigation)}">
      ${join(nav)}
    </nav>
    <div class="tools">
      <a class="language" href="${alternate}" hreflang="${other}" lang="${other}">${icons.globe}${esc(common.language)}</a>
      <button type="button" class="theme" aria-label="${esc(common.theme)}" aria-pressed="false" hidden>${icons.moon}${icons.sun}</button>
    </div>
  </header>
  ${id === 'index' ? home(p) : manual(p)}
  <footer>
    <span>${esc(common.version)}</span>
    <span>${inline(common.release)}</span>
  </footer>
  <div class="feedback" role="status" aria-atomic="true" data-selected="${esc(common.selected)}" data-unavailable="${esc(common.unavailable)}"></div>
</body>
</html>
`
    }
  }
  return result
}

export function downloadHelp(lang, key, file) {
  const words = copy.common[lang].downloads
  return {
    text: esc(words.link.replace('{file}', file)),
    action: esc(words[key]),
    web: esc(words.web),
  }
}

function changedPages() {
  const folder = new URL('ko/', import.meta.url)
  const entry = lstatSync(folder, { throwIfNoEntry: false })
  if (entry && !entry.isDirectory()) throw Error('Expected a directory at docs/site/ko')
  return Object.entries(renderAll()).filter(([name, source]) => {
    const file = new URL(name, import.meta.url)
    const target = lstatSync(file, { throwIfNoEntry: false })
    if (!target) return true
    if (!target.isFile() || target.nlink !== 1) throw Error('Expected an unlinked file at docs/site/' + name)
    return readFileSync(file, 'utf8') !== source
  })
}

export function checkPages() {
  const stale = changedPages().map(([name]) => name)
  if (stale.length)
    throw Error('Outdated ' + stale.join(', ') + '. Edit docs/site/copy.json and run node docs/site/render.mjs')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.length === 3 && process.argv[2] === '--check') checkPages()
  else if (process.argv.length === 2) {
    const changed = changedPages()
    mkdirSync(new URL('ko/', import.meta.url), { recursive: true })
    for (const [name, source] of changed) writeFileSync(new URL(name, import.meta.url), source)
  } else throw Error('Usage: node docs/site/render.mjs [--check]')
}
