// Exercise a single change to each checked file without rewriting the checkout.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { checkFolio, checkHandout, checkLinks, checkOverview, handout } from './check-brand.mjs'

const read = (file) => readFileSync(new URL('../../' + file, import.meta.url), 'utf8')
test('the full checkout resolves documentation links and npm scripts', () => {
  console.log(checkLinks() + ' local links checked')
})

test('the English and Korean framework entry points agree and the old English link resolves', () => {
  const old = read('README.en.md')
  assert.match(old, /\]\(README\.md\)/)
  assert.match(old, /\]\(README\.ko\.md\)/)
  assert.doesNotMatch(old, /```|npm |node |\.\/kkwari/)
  const en = checkOverview('en', read('README.md'))
  assert.deepEqual(en, checkOverview('ko', read('README.ko.md')))
  // Parse the shipped example without running it or importing a project module.
  execFileSync(process.execPath, ['--input-type=module', '--check'], { input: en.script })
})

for (const [lang, file] of [['en', 'README.md'], ['ko', 'README.ko.md']]) {
  for (const [reason, before, after] of [
    ['demo before setup', '```sh\nnpm init -y', '```sh\nnode examples/quickstart/verify.mjs'],
    ['repository prerequisites before setup', '```sh\nnpm init -y', '`npm ci` · `./kkwari check`\n\n```sh\nnpm init -y'],
    ['registry release claim', lang === 'ko' ? 'npm 레지스트리에 배포하지 않았습니다' : 'has not been published to the npm registry',
      lang === 'ko' ? 'npm 레지스트리에 배포했습니다' : 'is available from the npm registry'],
    ['registry install', 'npm install --save-dev /path/to/kkwari-0.4.0.tgz', 'npm install --save-dev kkwari'],
    ['repository launcher', './node_modules/.bin/kkwari init', './kkwari init'],
    ['sample seeded during init', 'kkwari init', 'kkwari init --example folio'],
    ['wrong case', 'context meter --case add', 'context meter --case read'],
    ['missing rejection check', 'check meter --brief', 'check stock --brief'],
    ['API without its flag', 'new stock --api', 'new stock'],
    ['serving the project root', ' --directory dist', ''],
    ['HTML in the project root', '`dist/index.html`', '`index.html`'],
    ['wrong relative module path', "from './kkwari/index.mjs'", "from './dist/kkwari/index.mjs'"],
    ['Folio SDK in the app', "from './kkwari/index.mjs'", "from './kkwari.js'"],
    ['change-only listener', 'screen.watch(meter', 'screen.subscribe(meter'],
    ['keeping a hidden count', "?? '—'", "?? output.value"],
    ['invented action', 'add({ amount: 1 })', "controller.send('meter.add', { amount: 1 })"],
    ['wrong result field', 'row?.meterCount', 'row?.count'],
    ['two app owners', 'await startKkwari()', 'await startKkwari(); await startKkwari()'],
    ['wrong action binding', 'meter?.actions.add', 'meter?.actions.clear'],
    ['wrong action for a bot', 'meter.clear', 'meter.reset'],
    ['reset before permission', 'id="reset" hidden', 'id="reset"'],
    ['reset inferred from a number', 'reset.hidden = !clear', 'reset.hidden = !output.value'],
    ['wrong license link', '](LICENSE)', '](LICENSE.md)'],
    ['wrong initial case count', '`"cases":2`', '`"cases":4`'],
    ['wrong expected total', '**9**', '**10**'],
    ['wrong stock fixture', '**42**', '**41**'],
    ['wrong view expectation file', '`views.json`', '`columns.json`'],
    ['wrong role expectation file', /(`engine\/host\.json`[^\n]*?)`views\.json`/, '$1`columns.json`'],
    ['unconnected service walkthrough', '](examples/club/README', '](examples/standalone/README'],
    ['unconnected Worker protocol', /\]\(packages\/kkwari\/HOST/g, '](packages/kkwari/README'],
    ['wrong read action', '`stock.read`', '`stock.get`'],
    ['missing endpoint option', "endpoint: '/api/effect'", "endpoint: '/v1/store'"],
    ['wrong rejection code', '`INVALID_INPUT`', '`UNKNOWN`'],
    ['hidden startup failure', /`INVALID_INPUT`(?=[^\n]*\n\n```js)/, '`UNKNOWN`'],
    ['missing cleanup', 'app.close()', 'void app'],
    ['closing on cached navigation', '  const screen =', "  window.addEventListener('pagehide', () => app.close())\n  const screen ="],
    ['missing document language', '<html lang=', '<html data-lang='],
    ['contributing goes nowhere', '](CONTRIBUTING.md)', '](README.md)'],
  ]) {
    test(file + ' rejects ' + reason, () => {
      const page = read(file)
      const changed = page.replace(before, after)
      assert.notEqual(changed, page, 'Check the test input')
      assert.throws(() => checkOverview(lang, changed), assert.AssertionError)
    })
  }
}

test('Folio keeps its own executable examples in both languages', () => {
  const en = read('docs/kkwari/folio.md')
  assert.deepEqual(checkFolio('en', en), checkFolio('ko', read('docs/kkwari/folio.ko.md')))
  assert.throws(() => checkFolio('en', en.replace("from './kkwari.js'", "from 'kkwari'")), assert.AssertionError)
  assert.throws(() => checkFolio('en', en.replace('if (!event.persisted) detach()', 'detach()')), assert.AssertionError)
  assert.throws(() => checkFolio('en', en.replace('](rename.ko.md)', '](README.md)')), assert.AssertionError)
})

const html = 'kkwari-proposal.html'
const text = 'introduction.md'
for (const [reason, file, before, after] of [
  ['wrong ZIP before the command', html, 'kkwari-0.4.0-source-candidate.zip', 'kkwari-introduction.zip'],
  ['missing full checkout in the text overview', text, 'kkwari-development-review.zip', 'kkwari-source-review.zip'],
  ['wrong increment', html, 'scope="row">+9,997', 'scope="row">+9,998'],
  ['narrow screen label', html, 'data-label="CLI"', 'data-label="MCP"'],
  ['wrong unit', html, '<dd>9개</dd>', '<dd>8회</dd>'],
  ['mixed up events', html, 'Stale orders sent', 'Orders saved'],
  ['unknown recount command', html, '--costs', '--grade'],
  ['missing preparation cost', html, '30.99', '23.80'],
  ['missing automation question', html, 'AI agents and bots', 'two screens'],
  ['advising a client to reuse a stale action', text, 'STALE_VIEW', 'READY'],
  ['mismatched MCP result', html, 'data-label="MCP">Rejected', 'data-label="MCP">Allowed'],
  ['incorrect number of submissions', html, '<dd>9</dd>', '<dd>8</dd>'],
  ['wrong source in the online exercise', text, 'kkwari-0.4.0-source-candidate.zip', 'kkwari-source-review.zip'],
  ['unlabelled article', html, 'aria-labelledby="intro-en"', 'aria-labelledby="intro-ko"'],
  ['wrong language', html, 'href="#en"', 'href="#ko"'],
  ['unlabelled table', html, 'Public counter inputs and results by interface', ''],
  ['redirect', html, '</head>', '<meta http-equiv="refresh" content="0"></head>'],
  ['wrong quote in one language', text, '15,760', '15,670'],
  ['missing attribution', text, 'd37f3a0', 'HEAD'],
  ['missing source tree in ZIP', text, '## kkwari', '[see source](../README.md)'],
  ['private path in text', text, '## kkwari', '## kkwari /ho' + 'me/reviewer/project'],
  ['external image', 'mark.svg', '</svg>', '<image href="https://example.invalid/logo.png"/></svg>'],
  ['active content', 'kkwari.svg', '<svg ', '<svg onload="void(0)" '],
  ['external stylesheet', 'mark.svg', '<style>', '<style>@import "//example.invalid/style.css";'],
]) {
  test(reason, () => {
    const changed = handout[file].replace(before, after)
    assert.notEqual(changed, handout[file], 'Check the test input')
    assert.throws(() => checkHandout({ ...handout, [file]: changed }), assert.AssertionError)
  })
}
