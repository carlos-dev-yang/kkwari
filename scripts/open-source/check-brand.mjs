// Validate the installed-framework path separately from the repository's Folio exercises.
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { parse, parseFragment } from 'parse5'

const root = new URL('../../', import.meta.url)
const read = (file) => readFileSync(new URL(file, root), 'utf8')
const languages = [
  ['ko', 'README.ko.md'],
  ['en', 'README.md'],
]
const quick = 'node examples/quickstart/verify.mjs'
const quote = `./kkwari local edition run edition.quote '{"copies":101,"inks":2}'`
const practice = 'node examples/quickstart/practice.mjs'
const order = 'npm run example:order'
const candidateZip = 'kkwari-0.4.0-source-candidate.zip'
const recount = 'node experiments/authoring/report.mjs --costs'
const introZip = 'kkwari-introduction.zip'
const sourceZip = 'kkwari-source-review.zip'
const developmentZip = 'kkwari-development-review.zip'

// The bundle generator writes these exact strings after checking them.
export const handout = Object.freeze({
  'kkwari-proposal.html': read('docs/open-source/brief.html'),
  'introduction.md': read('docs/kkwari/introduction.md'),
  'kkwari.svg': read('docs/brand/kkwari.svg'),
  'mark.svg': read('docs/brand/mark.svg'),
})
const sources = [
  'docs/README.md', 'docs/walkthrough.ko.md', 'docs/walkthrough.en.md',
  'CONTRIBUTING.md', 'CHANGELOG.md', 'docs/research/field-notes.md',
  ...['docs/research/README', 'docs/research/failures', 'docs/research/architecture',
    'docs/open-source/checklist', 'docs/framework/README', 'evidence/framework/v0.4/README',
    'evidence/authoring/README', 'evidence/approval/README', 'examples/README']
    .flatMap((file) => [file + '.md', file + '.ko.md']),
  'docs/brand/README.md', 'docs/kkwari/introduction.md', 'docs/open-source/proposal.ko.md',
  'README.md', 'README.ko.md', 'README.en.md', 'docs/kkwari/folio.md', 'docs/kkwari/folio.ko.md',
]
const blocks = (page) => [...page.matchAll(/^```(\w+)\n([\s\S]*?)\n```/gm)]
const commands = (snippets) => snippets.filter(([, kind]) => kind === 'sh').flatMap(([, , body]) => body.split('\n'))

// Neither translation is the oracle for the other. No shell text from a
// Markdown file is executed here. The package suite runs an actual installation.
const bin = './node_modules/.bin/kkwari '
const setup = ['npm init -y', 'npm install --save-dev /path/to/kkwari-0.4.0.tgz', bin + 'init']
const counter = [bin + 'new meter', bin + 'context meter --case add', bin + 'check meter --brief',
  'rustup target add wasm32-unknown-unknown', bin + 'build']
const api = [bin + 'new stock --api', bin + 'check --brief', bin + 'build']

export function checkOverview(lang, page) {
  const ko = lang === 'ko'
  const suffix = ko ? '.ko.md' : '.md'
  const [, file] = languages.find(([id]) => id === lang)
  for (const link of [ko ? 'README.md' : 'README.ko.md', 'docs/framework/README' + suffix,
    'examples/standalone/README' + suffix, 'docs/kkwari/folio' + suffix, 'CONTRIBUTING.md'])
    assert(page.includes('](' + link + ')'), file + ' missing ' + link)
  // The host and the starter have separate coverage obligations. A second
  // correct reference elsewhere cannot compensate for a broken first example.
  const paragraphs = page.split(/\n\n+/)
  const rule = paragraphs.find(p => p.includes('`engine/features/meter/`'))
  assert(rule?.includes('`views.json`') && rule.includes('`cases/`'), file + ' missing meter assertions')
  const host = paragraphs.find(p => p.includes('`engine/host.json`') && p.includes('`build`'))
  assert(host?.includes('`views.json`'), file + ' missing host assertions')
  for (const term of ['AI', 'Rust', 'Worker', 'docs/brand/kkwari.svg', '](LICENSE)', 'MIT', 'meter.clear', 'MCP', '](docs/framework/headless' + suffix + ')', '](docs/research/architecture' + suffix + ')',
    '](evidence/authoring/README' + suffix + ')', 'kkwari run meter', ko ? '소스로 공개했습니다' : 'is available as source',
    ko ? '받지 않습니다' : 'are closed', 'npm run pack:framework', 'npm run test:framework',
    'engine/Cargo.toml', 'engine/Cargo.lock', 'engine/build.rs', 'engine/features/meter/',
    '`views.json`', '**9**', '10,000', '**42**', 'INVALID_RESPONSE', '`stock.read`', '`screen.detach()`', '`app.close()`'])
    assert(page.includes(term), file + ' missing ' + term)
  assert.doesNotMatch(page, /\bnpx\s+kkwari\b|\bnpm\s+(?:i|add|install)\b[^\n`]*\s+kkwari(?:@|\s|`|$)/)
  const preview = 'python3 -m http.server 4173 --bind 127.0.0.1 --directory dist'
  assert.deepEqual([...page.matchAll(/`(python3 -m http\.server [^`]+)`/g)].map((m) => m[1]), [preview])
  const snippets = blocks(page)
  assert.equal(snippets[0]?.[1], 'sh')
  const opening = page.slice(0, snippets[0].index)
  for (const link of ['examples/club/README' + suffix, 'packages/kkwari/HOST' + suffix,
    'docs/site/' + (ko ? 'ko/' : '') + 'index.html'])
    assert(opening.includes('](' + link + ')'), file + ' missing opening link to ' + link)
  assert.match(opening, ko ? /npm 레지스트리에 배포하지 않/ : /not (?:been )?published to the npm registry/i)
  assert.doesNotMatch(opening, /(?:\.\/kkwari\b|\bnpm (?:ci|run)\b|node examples\/)/)
  assert.deepEqual(snippets[0][2].split('\n'), setup, file + ' should install the local tarball in the app')
  const firstApp = [...setup, ...counter, ...api]
  const steps = commands(snippets)
  assert.deepEqual(steps.slice(0, firstApp.length), firstApp, file + ' must check the meter before building')
  const example = snippets.find(([, kind]) => kind === 'html')?.[2]
  assert(example && page.indexOf(example) > page.indexOf(bin + 'build'))
  assert(page.slice(0, page.indexOf(example)).includes('`dist/index.html`'), file + ' must serve only dist/')
  const stock = page.indexOf(bin + 'new stock --api')
  assert(page.indexOf(example) < stock, 'Start with a local feature')
  for (const item of ['`"ok":true`', '`"cases":2`', '`"viewChecks":1`', '`INVALID_INPUT`'])
    assert(page.slice(0, stock).includes(item), file + ' missing meter result ' + item)
  const startup = blocks(page.slice(stock)).find(([, kind]) => kind === 'js')
  assert.equal(startup?.[2], "const app = await startKkwari({ endpoint: '/api/effect' })")
  assert(page.slice(stock, stock + startup.index).includes('`INVALID_INPUT`'), file + ' must explain startup without an endpoint')
  const errors = []
  const doc = parse(example, { onParseError: (e) => errors.push(e.code) })
  assert.deepEqual(errors, [], file + ' contains invalid HTML')
  assert.equal(attr(select(doc, 'html')[0], 'lang'), lang)
  assert.equal(attr(select(doc, 'output')[0], 'aria-label'), ko ? '합계' : 'Total')
  const buttons = select(doc, 'button')
  assert.equal(buttons.length, 2)
  const reset = buttons[1]
  assert.equal(attr(reset, 'id'), 'reset')
  assert.equal(attr(reset, 'hidden'), '')
  assert.equal(content(reset), ko ? '초기화' : 'Reset')
  const scripts = select(doc, 'script')
  assert.equal(scripts.length, 1)
  assert.equal(attr(scripts[0], 'type'), 'module')
  const script = scripts[0].childNodes.map((node) => node.value).join('')
  const js = content(scripts[0])
  assert.equal(js.match(/\bstartKkwari\(/g)?.length, 1)
  for (const term of ["import { startKkwari } from './kkwari/index.mjs'", 'await startKkwari()',
    "output.value = meter?.row?.meterCount ?? '—'", 'const add = meter?.actions.add', 'add({ amount: 1 })',
    'const screen = app.flows.meter.attach()', 'screen.watch(meter =>',
    'const clear = meter?.actions.clear', 'reset.hidden = !clear', 'clear().catch(console.error)'])
    assert(js.includes(term), file + ' missing ' + term)
  assert.doesNotMatch(js, /\b(?:fetch|Worker|WebSocket|10000|pagehide|app\.close)\b|\bscreen\.detach\(|\/v1\//)
  return { steps, script }
}

export function checkFolio(lang, page) {
  const suffix = lang === 'ko' ? '.ko.md' : '.md'
  for (const link of ['../../examples/README' + suffix, '../../examples/quickstart/README' + suffix,
    '../../examples/order/README' + suffix, 'README.md', 'rename.ko.md', '../client/registration.ko.md'])
    assert(page.includes('](' + link + ')'), lang + ' Folio guide missing ' + link)
  for (const term of [order, 'PASS', 'EXPECTED FAILURE', '15,760', '31,000', '56,000', '/assets/kkwari.js', 'KkwariError'])
    assert(page.includes(term), lang + ' Folio guide missing ' + term)
  const snippets = blocks(page)
  const steps = commands(snippets)
  for (const step of [quick, quote, practice, 'npm ci', 'npm run dev', 'npm run pack:client',
    './kkwari ui shop totalKrw', './kkwari check market --brief',
    './folio -site site -db store.json -port 4710', 'npm run verify'])
    assert(steps.includes(step), lang + ' Folio guide missing ' + step)
  const example = snippets.find(([, kind]) => kind === 'js')?.[2]
  assert.match(example, /startKkwari\('shop'/)
  assert.match(example, /shop\.totalKrw\.watch\(/)
  assert.doesNotMatch(example, /\b(?:fetch|Worker|WebSocket|3000|50000|56000)\b|\/v1\//)
  assert.match(example, /from '\.\/kkwari\.js'/)
  if (example.includes('pagehide')) assert.match(example, /if \(!event\.persisted\) detach\(\)/)
  return { steps, example }
}

export function checkGuides() {
  const app = languages.map(([lang, file]) => checkOverview(lang, read(file)))
  const folio = languages.map(([lang]) => checkFolio(lang, read('docs/kkwari/folio' + (lang === 'ko' ? '.ko.md' : '.md'))))
  assert.deepEqual(app[0], app[1], 'Use the same framework commands and example in both languages')
  assert.deepEqual(folio[0], folio[1], 'Use the same Folio commands and example in both languages')
}

// Also catch links that work on a case-insensitive laptop but fail on Linux.
const directories = new Map()
function checkPath(link, detail) {
  assert(link.href.startsWith(root.href) && existsSync(link), detail)
  let dir = root
  for (const part of link.pathname.slice(root.pathname.length).split('/').filter(Boolean)) {
    if (!directories.has(dir.href)) directories.set(dir.href, new Set(readdirSync(dir)))
    assert(directories.get(dir.href).has(decodeURIComponent(part)), detail)
    dir = new URL(part + '/', dir)
  }
}
export function checkLinks() {
  const npmScripts = JSON.parse(read('package.json')).scripts
  let links = 0
  for (const file of sources) {
    const source = read(file)
    const url = new URL(file, root)
    assert.doesNotMatch(source, /!\[[^\]]*\]\(https?:|\.\/relay\b|startRelay\b|npm (?:i|install) @?kkwari/)
    for (const [, name] of source.matchAll(/\bnpm run ([a-zA-Z0-9:-]+)/g))
      assert(Object.hasOwn(npmScripts, name), file + ' mentions an unknown npm script ' + name)
    for (const [markup] of source.matchAll(/<img\b[^>]*>/gi)) {
      const [img] = parseFragment(markup).childNodes
      assert(img.attrs.every(({ name }) => ['src', 'alt', 'width', 'height'].includes(name)))
      const src = img.attrs.find(({ name }) => name === 'src')?.value
      assert(src && img.attrs.some(({ name }) => name === 'alt'), file + ' → ' + markup)
      checkPath(new URL(src, url), file + ' → ' + src)
      links++
    }
    for (const [, target] of source.matchAll(/\]\(([^)\s]+)\)/g)) {
      const link = new URL(target, url)
      if (link.protocol !== 'file:') {
        assert(link.protocol === 'https:' || link.protocol === 'http:' && link.hostname === '127.0.0.1', target)
        continue
      }
      checkPath(link, file + ' → ' + target)
      if (link.hash && link.pathname.endsWith('.md')) {
        // The referenced headings here are plain text with unique names.
        const headings = [...readFileSync(link, 'utf8').matchAll(/^#+ (.+)$/gm)]
          .map(([, title]) => title.toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu, '').replaceAll(' ', '-'))
        assert(headings.includes(decodeURIComponent(link.hash.slice(1))), file + ' → ' + target)
      }
      links++
    }
  }

  return links
}

function* nodes(element) {
  yield element
  for (const child of element.childNodes ?? []) yield* nodes(child)
}
const attr = (node, name) => node.attrs?.find((a) => a.name === name)?.value
const content = (node) => [...nodes(node)].map((n) => n.value ?? '').join('').replace(/\s+/g, ' ').trim()
const select = (node, tag) => [...nodes(node)].filter((n) => n.tagName === tag)
const shapes = (node) => [...nodes(node)].filter((n) => ['path', 'circle'].includes(n.tagName))
  .map((n) => [n.tagName, ...n.attrs.map(({ name, value }) => [name, value])])

// Only the two language anchors may navigate. The SVG namespace is an
// identifier, not a network request. Neither SVG file is fetched by the HTML.
const svgTags = ['svg', 'style', 'g', 'path', 'circle']
const htmlTags = [...svgTags, 'html', 'head', 'title', 'meta', 'body', 'main', 'article', 'header',
  'footer', 'section', 'div', 'span', 'a', 'h1', 'h2', 'h3', 'p', 'strong', 'code', 'table',
  'thead', 'tbody', 'tr', 'th', 'td', 'dl', 'dt', 'dd']

function offline(source, file) {
  const text = source.replace('xmlns="http://www.w3.org/2000/svg"', '')
  assert.doesNotMatch(text, /(?:https?:|file:|\/\/|[A-Z]:\\|\/(?:Users|home|private|tmp|var|Volumes)\/)/i, file)
  assert.doesNotMatch(text, /@import|@font-face|url\s*\(|image-set\s*\(|<\?|\\|\.\/relay\b|startRelay\b/i, file)
}

function markup(source, file, svg = false) {
  const errors = []
  const tree = (svg ? parseFragment : parse)(source, { onParseError: (e) => errors.push(e.code) })
  assert.deepEqual(errors, [], file)
  const tags = svg ? svgTags : htmlTags
  for (const node of nodes(tree)) {
    if (!node.tagName) continue
    assert(tags.includes(node.tagName), file + ' unexpected ' + node.tagName)
    for (const { name, value } of node.attrs) {
      assert(!/^(?:on|src|action|style|ping|background|xml:base)/i.test(name), file + ' ' + name)
      if (name === 'http-equiv') assert.equal(value, 'Content-Security-Policy')
      if (name === 'href') assert(node.tagName === 'a' && ['#ko', '#en'].includes(value))
      if (name !== 'xmlns') offline(value, file)
    }
  }
  return tree
}

export function checkHandout(files) {
  for (const [file, source] of Object.entries(files)) offline(source, file)
  const manual = files['introduction.md']
  // This Markdown file travels without the repository or a renderer.
  assert.doesNotMatch(manual, /<|\]\s*[\[(]|^\s*\[[^\]]+\]:/m)
  const parts = manual.split(/^---$/m)
  assert.equal(parts.length, 2)
  const doc = markup(files['kkwari-proposal.html'], 'brief.html')
  const logo = shapes(markup(files['kkwari.svg'], 'kkwari.svg', true))
  const icon = shapes(markup(files['mark.svg'], 'mark.svg', true))
  assert(icon.length && logo.length > icon.length)
  assert.deepEqual(logo.slice(0, icon.length), icon, 'The header and icon must share the same mark')
  const ids = [...nodes(doc)].map((node) => attr(node, 'id')).filter(Boolean)
  assert.equal(ids.length, new Set(ids).size, 'Duplicate fragment target')
  assert.equal(select(doc, 'a').length, 2)
  const sections = select(doc, 'article')
  assert.equal(sections.length, languages.length)
  for (const [index, [lang]] of languages.entries()) {
    const ko = lang === 'ko'
    const article = sections[index]
    assert.equal(attr(article, 'id'), lang)
    assert.equal(attr(article, 'lang'), lang)
    assert.equal(attr(article, 'tabindex'), '-1')
    const [heading] = select(article, ko ? 'h1' : 'h2')
    assert.match(content(heading), ko ? /AI.*봇.*웹.*UI/ : /web interfaces.*AI agents.*bots/i)
    assert.equal(attr(heading, 'id'), 'intro-' + lang)
    assert.equal(attr(article, 'aria-labelledby'), 'intro-' + lang)
    const [anchor] = select(article, 'a')
    const next = ko ? 'en' : 'ko'
    assert.equal(select(article, 'a').length, 1)
    assert.equal(attr(anchor, 'href'), '#' + next)
    assert.equal(attr(anchor, 'lang'), next)
    assert.equal(attr(anchor, 'hreflang'), next)
    assert.deepEqual(shapes(article), logo, lang + ' handout logo differs from the repository header')
    const text = content(article)
    for (const guide of [text, parts[index]]) {
      const setup = guide.split(recount)[0]
      assert(setup.includes(candidateZip), lang + ' needs the 0.4 source ZIP before the recount')
      assert(guide.includes(recount), lang + ' needs an offline recount')
    }
    for (const zip of [introZip, sourceZip, developmentZip])
      assert(parts[index].split(quick)[0].includes(zip), lang + ' text needs ' + zip + ' before the command')
    for (const expected of ['Rust', '9,997', '10,000', 'CLI', 'MCP', 'detach()',
      '28.39', '23.80', '28.44', '30.99',
      ko ? 'npm에는 배포하지 않' : 'No npm package has been published']) {
      assert(text.includes(expected), lang + ' HTML missing ' + expected)
      assert(parts[index].includes(expected), lang + ' Markdown missing ' + expected)
    }
    for (const expected of ['view_get', 'view_send', 'STALE_VIEW', 'meter.clear',
      bin + 'init', bin + 'new meter', bin + 'run meter', 'mcp meter',
      '28,000', '3,000', '31,000', '56,000', quick, '15,760', 'PASS', 'd37f3a0', practice, order, 'EXPECTED FAILURE', ko
      ? '주문 전송 1회, 주문 결과 조회 2회, 저장 1건, Worker 교체 0회'
      : 'one order submission, two order status checks, one saved order and no Worker replacement'])
      assert(parts[index].includes(expected), lang + ' Markdown missing ' + expected)
    assert.deepEqual(select(article, 'code').filter((n) => attr(n, 'class') === 'run').map(content), [recount])
    const [table] = select(article, 'table')
    assert.match(attr(table, 'aria-label') ?? '', ko ? /카운터/ : /counter/i)
    assert.deepEqual(select(table, 'th').map(content), ko
      ? ['입력', '브라우저', 'CLI', 'MCP', '+9,997', '+1']
      : ['Input', 'Browser', 'CLI', 'MCP', '+9,997', '+1'])
    assert.deepEqual(select(table, 'th').map((n) => attr(n, 'scope')), ['col', 'col', 'col', 'col', 'row', 'row'])
    const columns = select(table, 'th').slice(0, 4).map(content)
    for (const row of select(table, 'tr').slice(1)) {
      const cells = [...select(row, 'th'), ...select(row, 'td')]
      assert.deepEqual(cells.map((n) => attr(n, 'data-label')), columns, 'Narrow screens need the same labels')
    }
    const rejected = ko ? '거부' : 'Rejected'
    assert.deepEqual(select(table, 'td').map(content), ['10,000', '10,000', '10,000', rejected, rejected, rejected])
    assert.deepEqual(select(article, 'dt').map(content), ko
      ? ['승인 과제', '채점한 판본', '만료된 주문 전송', '판본당 정상 저장']
      : ['Approval tasks', 'Versions graded', 'Stale orders sent', 'Saves per version'])
    assert.deepEqual(select(article, 'dd').map(content), ko ? ['8건', '9개', '0건', '1건'] : ['8', '9', '0', '1'])
  }
}
checkHandout(handout)
checkGuides()
if (import.meta.main) console.log('Brand checks passed · two languages · ' + checkLinks() + ' local links · offline HTML, text and SVG')
