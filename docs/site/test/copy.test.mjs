import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, linkSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { attr, contents, document, examples, flatten, read, root, tags } from './document.mjs'
import { renderAll } from '../render.mjs'

const original = JSON.parse(read('copy.json'))
const rendered = renderAll(original)

test('all committed pages come from the two editable versions', () => {
  assert.equal(Object.keys(rendered).length, 10)
  for (const [path, html] of Object.entries(rendered))
    assert.equal(read(path), html, path + ' has drifted from copy.json. Run node docs/site/render.mjs.')
})

test('offline pages preserve the kkwari lettering and final i tab icon', () => {
  const { brand, favicon } = JSON.parse(read('source/graphics.json'))
  const shapes = svg => svg.match(/<(?:path|circle) [^>]+>/g)
  const word = read('../brand/kkwari.svg')
  assert.deepEqual(shapes(brand), shapes(word))
  assert.equal(decodeURIComponent(favicon.slice('data:image/svg+xml,'.length)),
    read('../brand/mark.svg').trim().replace(/\s+/g, ' '))
  for (const html of Object.values(rendered)) {
    assert(html.includes(brand))
    assert(html.includes('rel="icon" href="' + favicon + '"'))
  }
})

for (const lang of ['ko', 'en']) {
  const page = id => document(rendered[(lang === 'ko' ? 'ko/' : '') + id + '.html'])
  const ko = lang === 'ko'
  test(lang + ' · compare interfaces or go straight to setup', () => {
    const nodes = page('index')
    const [first, setup] = tags(flatten(tags(nodes, 'main')[0]), 'a')
    assert.equal(attr(first, 'class'), 'primary')
    assert.equal(attr(first, 'href'), '#automation')
    assert.match(contents(first), ko ? /좌석/ : /seat/i)
    assert.equal(attr(setup, 'href'), 'guide.html')
    assert.match(contents(setup), ko ? /설치|시작/ : /install|get started/i)
    assert.match(contents(tags(nodes, 'h1')[0]), ko ? /사람.*AI/ : /people.*AI/i)
    const pitch = contents(nodes.find(n => attr(n, 'class') === 'pitch'))
    assert.match(pitch, ko ? /업무 규칙.*Rust.*한 번/ : /rules.*once in Rust/)
    assert.match(pitch, ko ? /버튼.*AI.*MCP.*입력 형식.*봇.*CLI/ : /buttons.*AI agent.*MCP.*input schemas.*bot.*CLI/i)
    assert.match(contents(nodes.find(n => attr(n, 'aria-labelledby') === 'outcomes')), ko ? /파일/ : /file/)
    assert.ok(tags(nodes, 'a').some(node => attr(node, 'href') === 'reference.html#mcp'))
  })
  test(lang + ' · copy buttons distinguish success, manual copy and selection failure', () => {
    const successes = new Set()
    for (const id of ['index', 'guide', 'reference', 'print-club', 'architecture']) {
      const nodes = page(id)
      const feedback = nodes.find(n => attr(n, 'class') === 'feedback')
      const buttons = tags(nodes, 'button').filter(b => attr(b, 'class') === 'copy-button')
      assert.ok(buttons.length)
      const labels = new Set()
      for (const button of buttons) {
        const label = attr(button, 'aria-label')
        assert.match(label, ko ? /복사/ : /Copy/)
        assert.ok(!labels.has(label), 'each button identifies a different example')
        labels.add(label)
        const states = [attr(button, 'data-copied'), attr(feedback, 'data-selected'), attr(feedback, 'data-unavailable')]
        assert.equal(new Set(states).size, 3)
        assert.ok(!successes.has(states[0]), 'copy confirmation must identify its own example: ' + label)
        successes.add(states[0])
        for (const value of states) assert.match(value, ko ? /복사/ : /cop/i)
      }
    }
  })
  test(lang + ' · example matches its local host configuration', () => {
    const nodes = page('print-club')
    assert.deepEqual(JSON.parse(examples(nodes).manifest), JSON.parse(read('../../examples/club/host.json')))
    const text = contents(tags(nodes, 'article')[0])
    for (const phrase of ['node scripts/club/isolated.mjs', 'location', 'codes.mina', 'codes.jun', 'market.status', '매출'])
      assert.ok(text.includes(phrase), phrase)
    assert.match(text, ko ? /같은 계정/ : /same account/i)
    assert.match(text, ko ? /블루 가든/ : /Blue Garden/)
  })
}

test('changing one translation updates only its pages, without interpreting HTML', () => {
  const edit = structuredClone(original)
  edit.common.ko.skip = '본문 <b>읽기</b> & 이동'
  edit.guide.ko.title = '안내 "문구" 수정'
  const result = renderAll(edit)
  assert.equal(result['guide.html'], rendered['guide.html'])
  assert.match(result['ko/guide.html'], /본문 &lt;b&gt;읽기&lt;\/b&gt; &amp; 이동/)
  assert.match(result['ko/guide.html'], /안내 &quot;문구&quot; 수정/)
})

test('the copied examples escape translated labels within the example itself', () => {
  const edit = structuredClone(original)
  const label = 'A & "B" <button> </script>'
  Object.assign(edit.common.en.sample, { title: label, total: label, reset: label, online: label })
  const html = renderAll(edit)
  const counter = document(examples(document(html['guide.html'])).counter)
  assert.equal(tags(counter, 'button').length, 3)
  assert.equal(contents(tags(counter, 'button')[1]), label)
  assert.equal(attr(tags(counter, 'output')[0], 'aria-label'), label)
  assert.equal(contents(tags(counter, 'title')[0]), label)
  assert.doesNotMatch(examples(document(html['reference.html'])).connection, /<\/script>/)
})

test('untranslated or invalid blocks fail at the source', () => {
  for (const [mutate, where] of [
    [data => delete data.common.ko.selected, /selected/],
    [data => delete data.guide.en.sections.show.find(b => b.snippet === 'counter').copied, /counter/],
    [data => delete data.common.en.sample.reset, /sample.reset/],
    [data => { data.guide.ko.nextPage = 'javascript:bad' }, /nextPage/],
    [data => { data.index.ko.heading = 'no lines' }, /heading/],
    [data => delete data.guide.en.sections.check, /check/],
    [data => { data.index.ko.lead = '' }, /lead/],
    [data => { data.guide.en.sections.check.push({ sample: 'typo' }) }, /typo|sample/],
    [data => { data.guide.ko.sections.show.push('[공식](javascript:bad)') }, /link/i],
  ]) {
    const edit = structuredClone(original)
    mutate(edit)
    assert.throws(() => renderAll(edit), where)
  }
})

test('an editor can regenerate pages without npm, detect drift, and avoid writing through links', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'kkwari guide '))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  for (const name of ['render.mjs', 'copy.json', 'source'])
    cpSync(new URL(name, root), join(cwd, name), { recursive: true })
  const run = (...args) => spawnSync(process.execPath, ['render.mjs', ...args], { cwd, encoding: 'utf8' })
  const generate = run()
  assert.equal(generate.status, 0, generate.stderr)
  const path = join(cwd, 'ko/index.html')
  assert.equal(readFileSync(path, 'utf8'), rendered['ko/index.html'])
  assert.equal(run('--check').status, 0)
  const edit = structuredClone(original)
  edit.index.ko.lead = '수정한 첫 문단입니다.'
  writeFileSync(join(cwd, 'copy.json'), JSON.stringify(edit))
  const stale = run('--check')
  assert.equal(stale.status, 1)
  assert.match(stale.stderr, /ko\/index\.html/)
  assert.equal(run().status, 0)
  assert.equal(readFileSync(path, 'utf8'), renderAll(edit)['ko/index.html'])
  assert.equal(readFileSync(join(cwd, 'index.html'), 'utf8'), rendered['index.html'])
  const other = join(cwd, 'editor.txt')
  writeFileSync(other, 'untouched')
  for (const link of [symlinkSync, linkSync]) {
    rmSync(path)
    link(other, path)
    assert.equal(run().status, 1)
    assert.equal(readFileSync(other, 'utf8'), 'untouched')
  }
})
