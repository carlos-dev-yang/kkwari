// Bound the fault to one Go send operation. The only process serving the
// unchanged static assets is still Go. Do not run this binary as the demo.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync, readFileSync, rmSync, unlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { suite, until, amount, click, button, input, metric } from './support.mjs'

const dir = mkdtempSync(join(tmpdir(), 'kkwari-wire-'))
const path = resolve('backend/folio')
const runner = join(dir, 'folio')
function testGo() {
  const Replace = { [join(path, 'delivery_testlink.go')]: resolve('tests/client/delivery.go') }
  function wrap(file, replacements) {
    const name = join(path, file),
      target = join(dir, file)
    let raw = readFileSync(name, 'utf8')
    for (const [from, to] of replacements) {
      assert.equal(raw.split(from).length, 2, file + ' send hook')
      raw = raw.replace(from, to)
    }
    writeFileSync(target, raw)
    Replace[name] = target
  }
  wrap('gallery_io.go', [
    [
      'timer := time.NewTicker(8 * time.Second)',
      'if cutOnce(a,"sse") { _ = control.Flush(); return }\n timer := time.NewTicker(8 * time.Second)',
    ],
    [
      'heart := time.NewTicker(8 * time.Second)',
      'if cutOnce(a,"ws") { return }\n write = disorder("ballot", a, write)\n heart := time.NewTicker(8 * time.Second)',
    ],
    ['write(g.execute(a, b))', 'deliver(a, b, g.execute(a, b), write)'],
  ])
  wrap('push.go', [
    [
      'beat := time.NewTicker(8 * time.Second)',
      'channel:="changes"; if minutes>0 {channel="live"}; send = disorder(channel, site.actor, send)\n beat := time.NewTicker(8 * time.Second)',
    ],
  ])
  const overlay = join(dir, 'overlay.json')
  writeFileSync(overlay, JSON.stringify({ Replace }))
  execFileSync('go', ['build', '-overlay=' + overlay, '-mod=readonly', '-o', runner, '.'], {
    cwd: path,
    stdio: 'inherit',
  })
}

async function exercise({ dir, name, create, gallery, logs }) {
  const file = (x) => join(dir, x)
  const arm = (x) => writeFileSync(file(x), '1')
  const see = (x) => until(() => existsSync(file(x)), x)
  arm('start-seoyun-ws')
  arm('start-daon-sse')
  const [a, b, wall, room] = await Promise.all([
    create('seoyun', 'vote'),
    create('daon', 'vote?transport=sse'),
    create('wall', 'wall'),
    create('daon', 'room'),
  ])
  const choice = (p, key) => p.locator('article[data-sku=' + key + '] button')
  const total = (p, n) => p.getByText('총 ' + n + '명 참여', { exact: true }).waitFor()
  const first = await a.locator('body').getAttribute('data-engine')
  const startup = []
  for (const [actor, transport, route] of [
    ['seoyun', 'ws', 'socket'],
    ['daon', 'sse', 'stream'],
  ]) {
    await see('start-' + actor + '-' + transport + '-sent')
    const path = '/v1/gallery/' + route
    const rows = logs().filter((x) => x.actor === actor && x.path === path)
    assert.equal(rows.length, 2)
    const events = logs()
      .filter((x) => x.actor === actor && (x.path === path || x.path === '/v1/session'))
      .map((x) => x.path)
    assert.equal(events.filter((v) => v === '/v1/session').length, actor === 'seoyun' ? 2 : 3)
    assert.ok(events.slice(events.indexOf(path) + 1, events.lastIndexOf(path)).includes('/v1/session'))
    startup.push({ actor, transport, dials: rows.length, authorizedAgain: true })
  }
  assert.ok(logs().every((x) => x.kind === 'GET'))
  assert.ok(await choice(a, 'blue').isEnabled())
  assert.ok(await choice(b, 'coast').isEnabled())
  const before = logs().length
  arm('lose-seoyun')
  await choice(a, 'blue').click()
  await see('captured-seoyun')
  assert.deepEqual(gallery().Votes, { seoyun: 'blue' })
  assert.equal(gallery().Receipts.length, 1)
  await total(wall, 1)
  await total(b, 1)
  assert.equal(await a.locator('article button:enabled').count(), 0)
  await choice(b, 'coast').click()
  await total(wall, 2)
  assert.equal(gallery().Receipts.length, 2)
  unlinkSync(file('lose-seoyun'))
  await total(a, 2)
  await until(
    async () => (await choice(a, 'blue').getAttribute('aria-pressed')) === 'true',
    'my confirmed vote',
  )
  assert.ok(await choice(a, 'sun').isEnabled())
  const commands = () => readFileSync(file('commands'), 'utf8').trim().split('\n')
  assert.deepEqual(commands(), ['seoyun cast', 'seoyun status'])
  assert.equal(gallery().Receipts.length, 2)
  assert.equal(await a.locator('body').getAttribute('data-engine'), first)
  assert.equal(await a.evaluate(() => performance.getEntriesByName('kkwari.instance.gallery').length), 1)
  console.error(name, 'socket dropped after commit, one lookup, no replay')

  const marker = 'reverse-seoyun-ballot'
  arm(marker)
  await choice(b, 'blue').click()
  await see(marker + '-sent')
  await until(
    async () => (await a.locator('article[data-sku=blue] .line span').innerText()) === '2표',
    'latest result after disorder',
    3200,
  )
  await choice(a, 'sun').click({ timeout: 2700 })
  await until(() => gallery().Votes.seoyun === 'sun', 'cast after duplicate')
  await until(
    async () => (await choice(a, 'sun').getAttribute('aria-pressed')) === 'true',
    'selected on same socket',
  )
  assert.deepEqual(commands(), ['seoyun cast', 'seoyun status', 'seoyun cast'])
  assert.equal(
    logs()
      .slice(before)
      .filter((x) => x.kind === 'GET' && x.path === '/v1/gallery/socket').length,
    1,
  )
  const peer = await create('daon', 'shop')
  for (const key of ['changes', 'live']) arm('reverse-daon-' + key)
  await click(peer, '블루 가든 담기')
  await see('reverse-daon-changes-sent')
  await see('reverse-daon-live-sent')
  await amount(room, 31000)
  await input(room, '게시글 내용').fill('지연된 표본 뒤의 새 활동')
  await click(room, '게시하기')
  await metric(room, 'actionCount', 1)
  await click(peer, '블루 가든 한 장 더하기')
  await amount(room, 56000)
  assert.equal(logs().filter((x) => x.path === '/v1/live/stream').length, 1)
  assert.equal(logs().filter((x) => x.path === '/v1/changes/socket').length, 2)
  return {
    startup,
    go: 'controlled delivery after commit',
    actions: commands(),
    duplicateThenOlder: ['gallery/ws', 'changes/ws', 'live/sse'],
    unexpectedReconnects: 0,
  }
}
try {
  testGo()
  await suite(exercise, { runner, faults: ['socket', 'offline'] })
} finally {
  rmSync(dir, { recursive: true, force: true })
}
