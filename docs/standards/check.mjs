// This package is optional. It does not import any kkwari module.
// Launch test origins with no service credentials, use the fixed sample,
// and feed downloaded *local* response bytes to independent validators.
import { spawn, spawnSync, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { mkdtempSync, rmSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import Ajv from 'ajv/dist/2020.js'
import formats from 'ajv-formats'
import jsonld from 'jsonld'
import { cache, loadReferences } from './references.mjs'
import sources from './references.json' with { type: 'json' }
import pkg from './package.json' with { type: 'json' }

const root = resolve(import.meta.dirname, '../..')
const refs = loadReferences()
const schema = JSON.parse(refs['ard-schema.json'])
const context = JSON.parse(refs['schema-context.json'])
const ajv = new Ajv({ strict: false, allErrors: true })
formats(ajv)
const validate = ajv.compile({ ...schema, $ref: '#/$defs/ArdManifest' })
const documentLoader = async (url) => {
  assert.equal(url, 'https://schema.org')
  return { contextUrl: null, documentUrl: url, document: context }
}
const paths = ['/', '/en/', '/en/print/', '/print/', '/workshops/poster/']

async function withOrigin(mode, check) {
  const assets = mode === 'static'
  const args = assets
    ? ['publication/portable.mjs', 'dist/public']
    : ['scripts/publication.mjs', 'serve', '--port', '0', '--mode', mode]
  const child = spawn(process.execPath, args, {
    cwd: root,
    env: { PATH: process.env.PATH, PORT: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const lines = createInterface({ input: child.stdout })
  const closed = once(child, 'exit')
  try {
    const line = await Promise.race([
      once(lines, 'line', { signal: AbortSignal.timeout(15000) }).then(([s]) => s),
      closed.then(() => {
        throw Error('Cannot start ' + mode + ' sample. Run npm run build:tools first.')
      }),
    ])
    const origin = line.match(/http:\/\/127\.0\.0\.1:[1-9]\d*/)?.[0]
    assert.ok(origin, 'Expected a loopback server')
    return await check(origin, mode)
  } finally {
    lines.close()
    if (child.exitCode === null && child.signalCode === null) child.kill()
    await closed
  }
}

async function inspect(origin, mode, dir) {
  const canonical = mode === 'static' ? 'https://relay.example' : origin
  const request = async (path, opts = {}, status = 200) => {
    assert.equal(new URL(path, origin).origin, origin)
    const r = await fetch(origin + path, {
      ...opts,
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    })
    assert.equal(r.status, status, path)
    assert.equal(r.headers.has('set-cookie'), false)
    if (status !== 200) {
      assert.match(r.headers.get('content-type'), /^text\/html/)
      assert.match(r.headers.get('x-robots-tag'), /noindex/)
    }
    return r.text()
  }
  const save = (name, text) => writeFileSync(join(dir, mode + '-' + name), text)
  const map = await request('/sitemap.xml')
  execFileSync('xmllint', ['--nonet', '--noout', '--schema', join(cache, 'sitemap.xsd'), '-'], {
    input: map,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  const locs = [...map.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])
  assert.deepEqual(
    locs.sort(),
    paths.map((p) => canonical + p),
  )
  const catalog = JSON.parse(await request('/.well-known/ai-catalog.json'))
  assert.deepEqual(catalog, JSON.parse(await request('/.well-known/ard.json')))
  assert.ok(validate(catalog), JSON.stringify(validate.errors))
  assert.equal(catalog.entries.length, paths.length)
  const bad = structuredClone(catalog)
  bad.entries[0].url = 'not a URI'
  assert.equal(validate(bad), false)
  assert.ok(validate.errors.some((error) => error.keyword === 'format'))
  const pages = []
  for (const [i, path] of paths.entries()) {
    const html = await request(path)
    save(i + '.html', html)
    if (!i) {
      for (const [name, re] of [
        ['page.css', /href="(\/assets\/[a-f0-9]+\/page\.css)"/],
        ['icon.svg', /href="(\/assets\/[a-f0-9]+\/layers\.svg)"/],
      ])
        save(name, await request(html.match(re)[1]))
    }
    const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)[1])
    const [webPage, ...others] = await jsonld.expand(ld, { documentLoader, safe: true })
    assert.deepEqual(others, [])
    const vocabulary = 'http://schema.org/'
    assert.deepEqual(webPage['@type'], [vocabulary + 'WebPage'])
    const entry = catalog.entries.find((item) =>
      item.url.startsWith(canonical + path + 'document.json?v='),
    )
    const doc = JSON.parse(await request(path + 'document.json?v=' + entry.url.split('?v=')[1]))
    assert.equal(doc.demo, true)
    assert.equal(doc.url, canonical + path)
    for (const [key, value] of [
      ['name', doc.title],
      ['description', doc.summary],
      ['url', doc.url],
      ['inLanguage', doc.lang],
      ['image', doc.image.url],
      ['text', ld.text],
    ]) {
      const group = webPage[vocabulary + key]
      assert.equal(group.length, 1)
      assert.equal(group[0]['@value'] ?? group[0]['@id'], value)
    }
    const related = (webPage[vocabulary + 'relatedLink'] ?? []).map(
      (node) => node['@id'] ?? node['@value'],
    )
    assert.deepEqual(
      related,
      doc.links.map((link) => link.url),
    )
    pages.push({ path, type: webPage['@type'][0], links: related.length })
  }
  const headers = { accept: 'text/html' }
  save('gone.html', await request('/old-workshop/', { headers }, 410))
  save('missing.html', await request('/en/missing/', { headers }, 404))
  if (mode !== 'static') {
    for (const lang of ['ko', 'en']) {
      const path = (lang === 'en' ? '/en' : '') + '/current'
      const post = (copies) => ({
        method: 'POST',
        body: new URLSearchParams({ copies, inks: '2' }),
        headers,
      })
      const html = await request(path, post('101'))
      assert.ok(html.includes('19,060'))
      save(lang + '-form.html', html)
      save(lang + '-error.html', await request(path, post('false'), 400))
    }
  }
  return {
    mode,
    sitemapUrls: locs.length,
    xsd: true,
    ardEntries: catalog.entries.length,
    malformedUrlRejected: true,
    pages,
  }
}

const dir = mkdtempSync(join(tmpdir(), 'kkwari-markup-'))
try {
  const results = []
  for (const mode of ['static', 'hybrid', 'request'])
    results.push(await withOrigin(mode, (origin, mode) => inspect(origin, mode, dir)))
  const jar = join(import.meta.dirname, 'node_modules/vnu-jar/build/dist/vnu.jar')
  const run = spawnSync(
    'java',
    ['-jar', jar, '--format', 'json', '--stdout', '--also-check-css', '--also-check-svg', dir],
    {
      encoding: 'utf8',
      timeout: 90000,
      maxBuffer: 4 * 1024 * 1024,
    },
  )
  if (run.error) throw run.error
  if (!run.stdout) throw Error(run.stderr || 'Nu Html Checker did not return a report')
  const out = JSON.parse(run.stdout)
  assert.equal(run.status, 0, JSON.stringify(out.messages))
  assert.deepEqual(out.messages, [])
  const names = readdirSync(dir)
  const count = (ext) => names.filter((n) => n.endsWith(ext)).length
  const nu = {
    version: out.version,
    html: count('.html'),
    css: count('.css'),
    svg: count('.svg'),
    messages: out.messages,
  }
  assert.deepEqual([nu.html, nu.css, nu.svg], [29, 3, 3])
  const release = readFileSync(join(root, 'dist/public/current'), 'utf8').trim()
  console.log(
    JSON.stringify({ ok: true, release, sources, packages: pkg.dependencies, nu, results }, null, 2),
  )
} finally {
  rmSync(dir, { recursive: true, force: true })
}
