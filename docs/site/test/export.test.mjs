import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { archives } from './archives.mjs'
import { attr, contents, document, flatten, root, tags } from './document.mjs'

const executable = fileURLToPath(new URL('export.mjs', root))
const pages = ['index.html', 'guide.html', 'reference.html', 'print-club.html', 'architecture.html'].flatMap(p => [p, 'ko/' + p])
const files = [...pages, 'assets/physalis.webp', 'assets/site.css', 'assets/site.js']
const tgz = 'kkwari-0.4.0.tgz'
const archive = 'print-club.zip'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'kkwari private example '))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const { pack, zip, write } = archives(dir)
  function run(ok, name, ...args) {
    const dest = join(dir, name)
    const output = spawnSync(process.execPath, [executable, dest, ...args], { cwd: dir, encoding: 'utf8' })
    assert.equal(output.status, ok ? 0 : 1, output.stderr)
    return dest
  }
  return { dir, write, run, pack, zip }
}

test('export only the ten pages and their three local assets', t => {
  const { run } = fixture(t)
  const dir = run(true, 'docs only')
  const paths = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(d => d.isFile()).map(d => join(d.parentPath, d.name).slice(dir.length + 1))
  assert.deepEqual(paths.sort(), files.sort())
  for (const file of pages) {
    const page = readFileSync(join(dir, file), 'utf8')
    assert.doesNotMatch(page, /downloads\/|optional:/)
    assert(!tags(document(page), 'a').some(node => attr(node, 'download') !== undefined))
  }
})

test('add only supplied downloads, relative to the language and page, without changing file bytes', t => {
  const { run, pack, zip } = fixture(t)
  const pkg = pack()
  const example = zip()
  for (const [name, args] of [
    ['both', ['--package', pkg, '--club', example]],
    ['package only', ['--package', pkg]],
    ['app only', ['--club', example]],
  ]) {
    const dir = run(true, name, ...args)
    for (const file of pages) {
      const page = readFileSync(join(dir, file), 'utf8')
      const nodes = document(page)
      const live = tags(nodes, 'a').filter(a => attr(a, 'download') !== undefined || attr(a, 'href')?.includes('downloads/'))
      assert.equal(live.length, 0, file + ' must not navigate to archives before scripts run')
      const notices = nodes.filter(node => attr(node, 'class') === 'bundle-file')
      const templates = tags(nodes, 'template')
      const want = file.endsWith('print-club.html') ? example : /(?:index|guide)\.html$/.test(file) ? pkg : null
      const expected = args.includes(want) ? want : null
      assert.equal(notices.length, Number(!!expected), file)
      assert.equal(templates.length, notices.length, file)
      if (expected) {
        const ko = file.startsWith('ko/')
        const filename = expected === pkg ? tgz : archive
        const path = 'downloads/' + filename
        const notice = flatten(notices[0])
        assert.deepEqual(tags(notice, 'code').map(contents), [path])
        assert.match(contents(notices[0]), expected === pkg ? (ko ? /복사/ : /copy/i) : (ko ? /압축/ : /extract/i))
        const links = tags(flatten(templates[0].content), 'a')
        assert.equal(links.length, 1)
        assert.equal(attr(links[0], 'download'), '')
        assert.equal(attr(links[0], 'href'), (ko ? '../' : '') + path)
        assert.equal(contents(links[0]), ko ? filename + ' 받기' : 'Download ' + filename)
        assert.deepEqual(readFileSync(join(dir, path)), readFileSync(expected))
      }
    }
  }
})

test('reject stale or non-private metadata even under the candidate filename', t => {
  const { run, pack, zip } = fixture(t)
  // Synthetic archive metadata only. No existing package is relabeled or run.
  for (const [label, version, isPrivate] of [['stale', '0.3.1', true], ['non-private', '0.4.0', false]]) {
    const path = pack(version, isPrivate)
    assert(!existsSync(run(false, label, '--package', path)))
    assert(!existsSync(run(false, label + ' app', '--club', zip())))
  }
})

test('refuse a reused output directory and preserve its contents', t => {
  const { run, write } = fixture(t)
  const marker = write('existing/keep.txt', 'preserve me')
  run(false, 'existing')
  assert.equal(readFileSync(marker, 'utf8'), 'preserve me')
})

test('reject missing, linked, invalid, stale or incomplete inputs without leaving a bundle', t => {
  const { dir, run, write, pack, zip } = fixture(t)
  const bad = write('bad.tgz', 'this is not a package')
  const link = join(dir, 'alias.tgz')
  symlinkSync(pack(), link)
  assert(!existsSync(run(false, 'alias', '--package', link)))
  assert(!existsSync(run(false, 'empty', '--club', bad)))
  assert(!existsSync(run(false, 'absent', '--package', 'missing.tgz')))
  assert(!existsSync(run(false, 'without CSS', '--club', zip({ styled: false }))))
  pack('0.3.1')
  const old = zip()
  const current = pack()
  assert(!existsSync(run(false, 'mixed', '--package', current, '--club', old)))
  write('club/club.json', 'private state')
  assert(!existsSync(run(false, 'data', '--club', zip())))
  assert(!existsSync(run(false, 'typo', '--pakcage', bad)))
})
