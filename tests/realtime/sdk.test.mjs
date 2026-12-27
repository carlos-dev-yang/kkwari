import test from 'node:test'
import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import Ajv from 'ajv'
import { streamBundle, writeClient } from '../../scripts/stream-client.mjs'
import { startFolio } from '../../server/folio/site.mjs'
import { nodeLink } from '../../node/live-link.mjs'
import { demo, send, until } from './helper.mjs'

const schema = JSON.parse(readFileSync('runtime/stream-v2.schema.json'))
const validate = new Ajv({ strict: true }).compile(schema)
const bundle = await streamBundle()
const sdk = await import('data:text/javascript;base64,' + bundle.toString('base64'))
const publicNames = [
  'KkwariError', 'RelayError', 'openApp', 'openRealtime', 'openStream', 'openWorkerStream',
  'streamProtocol', 'viewProtocol',
]
test('one portable ES module, identical on both sites, with no domain or UI framework inside', async (t) => {
  const app = await demo(t, { headless: false })
  const site = await startFolio({ api: app.api })
  try {
    for (const origin of [site.urls.seoyun, app.urls.seoyun, app.urls.curator, app.urls.wall]) {
      const response = await fetch(origin + '/assets/kkwari.mjs')
      assert.equal(response.status, 200)
      assert.match(response.headers.get('content-type'), /javascript/)
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), bundle)
      const old = await fetch(origin + '/assets/relay.mjs')
      assert.equal(old.status, 200)
      assert.match(old.headers.get('content-type'), /javascript/)
      assert.equal(await old.text(), "export * from './kkwari.mjs'\n")
    }
    assert.ok(gzipSync(bundle, { level: 9 }).length < 8 * 1024)
    assert.doesNotMatch(bundle.toString(), /gallery\.|market\.|react-dom|shallowRef|node:/)
    assert.equal(sdk.streamProtocol, 'relay.stream/2')
    assert.equal(sdk.viewProtocol, 'relay.view/1')
    assert.deepEqual(Object.keys(sdk), publicNames)
    assert.equal(sdk.KkwariError, sdk.RelayError)
    assert.equal(sdk.KkwariError.name, 'KkwariError')
    const failure = new sdk.RelayError('CLOSED')
    assert.equal(failure.name, 'KkwariError')
    assert.ok(failure instanceof sdk.KkwariError)
  } finally {
    await site.close()
  }
})
// Give each import order a fresh ESM cache. A second bundle with identical
// bytes would create its own ownership table and a different error class.
async function publishedPair(t, oldFirst) {
  const dir = mkdtempSync(join(tmpdir(), 'kkwari-sdk-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  await writeClient(dir)
  assert.deepEqual(readFileSync(join(dir, 'kkwari-stream.mjs')), bundle)
  const load = (name) => import(pathToFileURL(join(dir, name + '-stream.mjs')))
  const first = await load(oldFirst ? 'relay' : 'kkwari')
  const other = await load(oldFirst ? 'kkwari' : 'relay')
  assert.notEqual(first, other)
  for (const entry of [first, other]) assert.deepEqual(Object.keys(entry), publicNames)
  for (const name of publicNames) assert.equal(first[name], other[name], name)
  return [first, other]
}

for (const kind of ['ws', 'sse'])
  test('public schema matches the independent ESM client and the real ' + kind + ' publisher', async (t) => {
    const [first, other] = await publishedPair(t, kind === 'ws')
    const app = await demo(t)
    const origin = app.urls.seoyun,
      root = origin + '/vote/view/'
    const sent = [],
      received = [],
      acks = []
    const owner = await first.openRealtime({
      connect(sink) {
        const ws = nodeLink(
          {
            url: root + (kind === 'ws' ? 'socket' : 'stream'),
            transport: kind,
            protocol: 'relay.stream.2',
            headers: { origin },
          },
          {
            ...sink,
            packet: (bytes, id) => {
              received.push(JSON.parse(bytes))
              sink.packet(bytes, id)
            },
          },
        )
        return async (bytes, id) => {
          sent.push(JSON.parse(bytes))
          if (ws) return ws(bytes)
          const res = await fetch(root + 'intent', {
            method: 'POST',
            body: bytes,
            signal: sink.signal,
            headers: { origin, 'x-relay-view': id, 'content-type': 'application/json' },
          })
          acks.push([res.status, await res.json()])
        }
      },
    })
    let group
    try {
      group = await other.openApp({ vote: () => owner })
      const c = owner.controller
      await assert.rejects(first.openApp({ vote: () => owner }), (e) =>
        e instanceof first.KkwariError && e instanceof other.RelayError && e.code === 'DUPLICATE_OWNER')
      assert.equal(group.controller.getSnapshot().vote, c.getSnapshot())
      await assert.rejects(send(c, 'cast', { sku: 1 }), { code: 'INVALID_TYPE', path: '$.input.sku' })
      const form = new FormData()
      form.append('sku', 'blue')
      const receipt = await send(c, 'cast', form)
      assert.equal(receipt.rows[0].choice, 'blue')
      assert.equal(group.controller.isCurrent(receipt), true)
      assert.equal(c.isCurrent(receipt), true)
      const retained = c.getSnapshot().actions[0]
      assert.ok(retained)
      await assert.rejects(c.send(receipt.actions[0]), { code: 'STALE_VIEW' })
      assert.equal(app.db().Receipts.length, 1)
      if (kind === 'sse') await until(() => acks.length === 2, 'two distinct acceptances')
      assert.deepEqual(
        acks,
        kind === 'sse'
          ? [
              [202, { accepted: true }],
              [202, { accepted: true }],
            ]
          : [],
      )
      app.revoke('seoyun')
      await until(() => c.getSnapshot().code === 'FORBIDDEN', 'revoke')
      assert.equal(group.controller.isCurrent(receipt), false)
      assert.deepEqual(group.controller.getSnapshot(), {})
      for (const target of [group.controller, c])
        await assert.rejects(target.send(retained), (e) =>
          e instanceof first.RelayError && e instanceof other.KkwariError && e.code === 'FORBIDDEN')
      assert.equal(app.db().Receipts.length, 1)
      assert.deepEqual(
        sent.map((p) => p.call),
        [1, 2],
      )
      assert.deepEqual(
        received.map((p) => p.seq),
        received.map((_, i) => i + 1),
      )
      assert.deepEqual(
        received.filter((p) => p.kind !== 'view').map((p) => p.kind),
        ['rejected', 'result', 'end'],
      )
      const result = received.find((p) => p.kind === 'result')
      const settled = received.filter((p) => Object.hasOwn(p, 'settles'))
      assert.equal(settled.length, 1)
      assert.equal(settled[0].settles, result.call)
      assert.equal(settled[0].seq, result.at)
      assert.equal(result.view, undefined)
      for (const p of [...sent, ...received]) assert.ok(validate(p), JSON.stringify(validate.errors))
      for (const bad of [
        { ...sent[0], protocol: 'relay.stream/1' },
        { ...result, view: settled[0].view },
        { ...settled[0], settles: true },
        { ...settled[0], view: { ...settled[0].view, actions: [], busy: true } },
        { ...result, settles: 1 },
        { ...sent[0], form: 'false' },
        { ...sent[0], input: 'field' },
        { ...sent[0], actor: 'curator' },
        { ...received[0], seq: 0 },
        { ...received[0], kind: 'ping' },
        { ...received[0], call: 1 },
        { ...received[0], view: { ...received[0].view, busy: true } },
        { ...received.at(-1), actor: 'other' },
        { ...received.at(-1), code: '' },
      ])
        assert.equal(validate(bad), false)
    } finally {
      await group?.close()
      owner.close()
    }
  })
