// Composition root. A static site and a request-rendered site use the
// exact same paths, public model and renderers. No per-agent content.
import { readFileSync } from 'node:fs'
import { root, local } from '../node/paths.mjs'
import { digest, fail, freeze, originOf } from './core.mjs'
import { dependencies, documentFor, resultFor, resultDescriptor } from './document.mjs'
import { html } from './render/html.mjs'
import { plainText } from './render/format.mjs'
import { markdown, discovery, indexes } from './render/discovery.mjs'
import { requirePlan } from './plan.mjs'
import { audit } from './audit.mjs'

// Buffers and Maps remain mutable in JS even under Object.freeze. Reject
// accidental changes between verification and the filesystem transaction.
const checked = new WeakMap()
function identity(snapshot) {
  return digest(
    JSON.stringify([
      snapshot.origin,
      snapshot.demo,
      [...snapshot.redirects],
      [...snapshot.gone],
      [...snapshot.pages],
      [...snapshot.files].map(([path, bytes]) => [path, digest(bytes)]),
    ]),
  )
}
export function requireChecked(snapshot) {
  if (!checked.has(snapshot) || checked.get(snapshot) !== identity(snapshot)) fail('UNCHECKED_RELEASE')
}

async function resources(files, interactive) {
  const source = {
    'page.css': 'publication/render/page.css',
    'print.webp': 'web/media/print.webp',
    'small.webp': 'web/media/print-small.webp',
    'layers.svg': 'web/layers.svg',
  }
  const content = Object.entries(source).map(([name, file]) => [name, readFileSync(root + file)])
  if (interactive) {
    const client = local()
      ? await (await import('../scripts/publication-client.mjs')).formBundle()
      : readFileSync(root + 'dist/public-form.mjs')
    content.push(['current.mjs', client])
  }
  // Each resource is immutable. A behavior-only change cannot change the
  // revision of the published facts or invalidate an unrelated image.
  const urls = {}
  for (const [name, bytes] of content) {
    const hash = digest(bytes)
    urls[name] = '/assets/' + hash.slice(0, 24) + '/' + name
    files.set(urls[name], bytes)
  }
  files.set('/schema/document-v1.json', readFileSync(root + 'publication/document-v1.schema.json'))
  return freeze({
    style: urls['page.css'],
    icon: urls['layers.svg'],
    small: urls['small.webp'],
    client: urls['current.mjs'],
    image: { url: urls['print.webp'], width: 1280, height: 704 },
  })
}

const formats = { html: '', json: 'document.json', text: 'document.txt', markdown: 'index.md' }
export function render(doc, format, { assets, live }) {
  if (format === 'json') return JSON.stringify(doc) + '\n'
  if (format === 'text') return plainText(doc)
  if (format === 'markdown') return markdown(doc)
  if (format === 'html') {
    const form = live && { ...live, descriptor: digest(JSON.stringify(resultDescriptor(doc, live.path))) }
    return html(doc, { assets, live: form })
  }
  fail('UNSUPPORTED_FORMAT')
}

export async function site(plan, source, { origin, mode = 'static', demo = true, only } = {}) {
  requirePlan(plan)
  origin = originOf(origin)
  if (!['static', 'hybrid', 'request'].includes(mode) || typeof demo !== 'boolean')
    fail('INVALID_SETTINGS')
  const files = new Map(),
    pages = new Map(),
    lookups = new Map(),
    redirects = new Map(),
    live = new Map(),
    documents = new Map()
  const home = plan.pages[plan.site.home]
  const homes = Object.fromEntries(
    [home, ...home.translations.map((id) => plan.pages[id])].map((p) => [p.lang, p.path]),
  )
  const assets = freeze({ ...(await resources(files, mode !== 'static')), homes })
  const config = { origin, image: assets.image, demo }
  const paths = Object.values(plan.pages)
    .map((page) => page.path)
    .sort()
  files.set('/robots.txt', Buffer.from('User-agent: *\nAllow: /\nSitemap: ' + origin + '/sitemap.xml\n'))
  files.set(
    '/sitemap.xml',
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
        paths.map((path) => '  <url><loc>' + origin + path + '</loc></url>').join('\n') +
        '\n</urlset>\n',
    ),
  )
  const alias = (from, to) => {
    redirects.set(from, to)
    if (from !== '/') redirects.set(from.slice(0, -1), to)
    redirects.set(from + 'index.html', to)
  }
  for (const { from, to } of plan.site.moved) alias(from, plan.pages[to].path)
  const gone = new Set(plan.site.gone.flatMap((p) => [p, p.slice(0, -1), p + 'index.html']))
  if (mode !== 'static') {
    for (const id of plan.site.live) {
      const { lang, read } = plan.pages[id]
      const endpoint = {
        path: lang === 'ko' ? '/current' : '/en/current',
        fields: plan.reads[read].inputSchema.properties,
      }
      live.set(id, endpoint)
      lookups.set(endpoint.path, { id, read, back: plan.pages[id].path, lang })
    }
  }
  const fixed =
    mode === 'request' ? null : await source.collect(only ? dependencies(plan, only) : undefined)
  async function get(id) {
    if (!Object.hasOwn(plan.pages, id)) fail('UNKNOWN_PAGE')
    if (documents.has(id)) return documents.get(id)
    const ids = dependencies(plan, id)
    const data = fixed ?? (await source.collect(ids))
    const doc = documentFor(plan, id, data, config)
    if (fixed || !ids.length) documents.set(id, doc)
    return doc
  }
  const pageContent = (id, doc, format) =>
    Buffer.from(render(doc, format, { assets, live: live.get(id) }))
  for (const [id, page] of Object.entries(plan.pages)) {
    if (only && id !== only) continue
    const path = page.path
    if (path !== '/') redirects.set(path.slice(0, -1), path)
    redirects.set(path + 'index.html', path)
    const doc = fixed ? await get(id) : null
    for (const [format, suffix] of Object.entries(formats)) {
      const name = path + suffix
      pages.set(name, {
        id,
        format,
        canonical: origin + path,
        lang: page.lang,
        ...(doc ? { revision: doc.revision } : {}),
      })
      if (doc) files.set(name, pageContent(id, doc, format))
    }
    if (doc) audit(doc, files)
  }
  if (fixed && !only) for (const [path, bytes] of discovery(plan, documents)) files.set(path, bytes)
  const snapshot = {
    mode,
    origin,
    demo,
    files,
    pages,
    redirects,
    gone,
    lookups,
    get,
    only,
    // Request rendering resolves all entries in a single collection. A
    // language pair cannot see two books, even for the discovery index.
    indexes: new Set(indexes),
    async index(path) {
      const all = await source.collect()
      const docs = new Map(Object.keys(plan.pages).map((id) => [id, documentFor(plan, id, all, config)]))
      return discovery(plan, docs).get(path)
    },
    async dynamic({ id, format }) {
      const doc = await get(id)
      return { bytes: pageContent(id, doc, format), revision: doc.revision }
    },
    async current(path, input, format) {
      const { id, read } = lookups.get(path)
      const rows = await source.latest(read, input)
      const { lang, title, path: href } = plan.pages[id]
      // An interactive lookup concerns only the selected row. It must not
      // query every example and every linked page before showing the total.
      const sample = documents.get(id) ?? {
        lang,
        title,
        url: origin + href,
        demo,
        columns: plan.reads[read].columns.map(({ name, unit, labels }) => ({
          name,
          unit,
          label: labels[lang],
        })),
      }
      const doc = resultFor(sample, rows, path)
      return { doc, bytes: Buffer.from(render(doc, format, { assets })) }
    },
  }
  if (mode === 'static' && !only) checked.set(snapshot, identity(snapshot))
  return Object.freeze(snapshot)
}
