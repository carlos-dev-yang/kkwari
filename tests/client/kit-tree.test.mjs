import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { exportSite } from '../../scripts/client/package-tree.mjs'

function trial(t, list = ['room.html', 'assets/kkwari.js']) {
  const root = mkdtempSync(join(tmpdir(), 'kkwari export '))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const src = join(root, 'site')
  const out = join(root, 'out')
  mkdirSync(join(src, 'assets'), { recursive: true })
  const put = (name, data) => writeFileSync(join(src, name), data)
  put('files.json', JSON.stringify(list))
  put('room.html', 'room')
  put('assets/kkwari.js', 'code')
  put('assets/kkwari.js.gz', gzipSync('code'))
  put('store.json', 'private')
  put('assets/backup.js', 'private')
  put('../outside', 'outside')
  return { src, out, put, run: () => exportSite(src, out) }
}

test('only manifest entries and their verified gzip representations reach consumers', (t) => {
  const { run, out } = trial(t)
  assert.deepEqual(run(), ['room.html', 'assets/kkwari.js'])
  assert.deepEqual(readdirSync(out).sort(), ['assets', 'room.html'])
  assert.deepEqual(readdirSync(join(out, 'assets')).sort(), ['kkwari.js', 'kkwari.js.gz'])
})
test('the distribution refuses stale gzip, aliases, traversal or links out of the site', (t) => {
  const a = trial(t)
  a.put('assets/kkwari.js.gz', gzipSync('different'))
  assert.throws(a.run, /gzip/)
  for (const item of ['../outside', '/room.html', 'assets/../room.html', 'assets/kkwari.js', 'assets\\kkwari.js']) {
    const b = trial(t, ['room.html', 'assets/kkwari.js', item])
    assert.throws(b.run, /Invalid/)
  }
  const c = trial(t, ['room.html', 'assets/kkwari.js', 'assets/link.js'])
  symlinkSync('../../outside', join(c.src, 'assets/link.js'))
  assert.throws(c.run, /Invalid/)
  const d = trial(t, ['room.html', 'assets/kkwari.js', 'mirror/room.html'])
  symlinkSync('.', join(d.src, 'mirror'))
  assert.throws(d.run, /Invalid/)
})
