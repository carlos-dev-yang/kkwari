// Isolate the page count from the number of distinct service requests.
// Keep the real Rust checks and all renderers in the measured CLI.
import assert from 'node:assert/strict'
import { cpSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { distribution } from './stats.mjs'
import { digest } from '../publication/core.mjs'

export function measurePages(copy, original) {
  const { dir, run, read, write } = copy
  const fixture = 'publication-growth'
  const source = join(dir, fixture)
  mkdirSync(source)
  for (const file of ['site.json', 'reads', 'pages'])
    cpSync(join(dir, 'publication', file), join(source, file), { recursive: true })
  const readPage = (id) => JSON.parse(read(fixture + '/pages/' + id + '.json'))
  const put = (id, page) => write(fixture + '/pages/' + id + '.json', JSON.stringify(page))
  const id = (i) => 'example-' + i
  const print = readPage('print')
  const rows = []
  function inspect(focus, count) {
    const options = focus ? ['print'] : []
    const result = run('./kkwari', ['docs', 'check', ...options, '--source', source, '--brief'])
    assert.equal(result.status, 0, result.stdout.slice(0, 500))
    const output = JSON.parse(result.stdout)
    assert.equal(output.ok, true)
    assert.equal(output.rebuilt, false)
    assert.equal(output.reads, focus ? 2 : 3)
    assert.equal(output.pages, focus ? 1 : count)
    if (focus) assert.deepEqual(output.inspected, ['/print/'])
    else assert.equal(new Set(output.inspected).size, count)
    return result.ms
  }
  const context = () => {
    const result = run('./kkwari', ['docs', 'context', 'print', '--source', source])
    assert.equal(result.status, 0)
    assert.equal(result.stdout, original)
    return Buffer.byteLength(result.stdout)
  }
  const trials = 5
  for (const extra of [0, 100, 500, 1000]) {
    if (extra) {
      const home = readPage('home')
      if (!home.links.includes(id(0))) home.links.push(id(0))
      put('home', home)
    }
    for (let i = 0; i < extra; i++) {
      const links = [2 * i + 1, 2 * i + 2].filter((n) => n < extra).map(id)
      put(id(i), {
        ...print,
        path: '/guide/' + id(i) + '/',
        title: '인쇄 예시 ' + i,
        translations: [],
        links: ['home', ...links],
      })
    }
    const count = extra + 5
    const contextBytes = context()
    const focus = [],
      full = []
    for (let i = 0; i < trials; i++) {
      put('print', { ...print, summary: print.summary + ' 검토 ' + (i + 1) })
      if (i % 2) full.push(inspect(false, count))
      focus.push(inspect(true, count))
      if (!(i % 2)) full.push(inspect(false, count))
    }
    put('print', print)
    assert.equal(context(), contextBytes)
    const times = (samples) => ({ ...distribution(samples), samples })
    const row = { pages: count, contextBytes, focus: times(focus), full: times(full) }
    rows.push(row)
    console.error('Publication pages', count, 'focused', row.focus.p50, 'all', row.full.p50)
  }
  // Focusing on one document cannot hide a bad reference anywhere in a plan.
  const last = id(999)
  put(last, { ...readPage(last), links: ['missing'] })
  const bad = run('./kkwari', ['docs', 'check', 'print', '--source', source, '--brief'])
  assert.equal(bad.status, 1)
  const { error } = JSON.parse(bad.stdout)
  assert.equal(error.code, 'BROKEN_LINK')
  assert.equal(error.path, '$.pages.' + last + '.links[0]')
  return {
    kind: 'synthetic pages sharing the same two estimates',
    trials,
    focusReads: 2,
    fullReads: 3,
    contextSha256: digest(original),
    rows,
    invalid: { code: error.code, path: error.path, ms: bad.ms },
  }
}
