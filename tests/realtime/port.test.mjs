import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { messages } from '../../node/live-link.mjs'
import { root } from '../../node/paths.mjs'
import { demo, until } from './helper.mjs'

const pkg = JSON.parse(execFileSync(root + 'kkwari', ['pack', 'gallery'], { encoding: 'utf8' }))
async function open(t, origin, base = '/vote') {
  const life = new AbortController()
  t.after(() => life.abort())
  const res = await fetch(origin + base + '/facts/stream', {
    headers: { origin, accept: 'text/event-stream' },
    signal: life.signal,
  })
  assert.equal(res.status, 200)
  const reader = messages(res.body)
  const receive = async () => JSON.parse((await reader.next()).value.data)
  const first = await receive()
  assert.equal(first.kind, 'frame')
  async function postRaw(body, session = first.session, caller = origin) {
    return fetch(origin + base + '/facts/command', {
      headers: { origin: caller, 'x-relay-source': session, 'content-type': 'application/json' },
      method: 'POST',
      body,
      signal: life.signal,
    })
  }
  return {
    ...first,
    receive,
    postRaw,
    submit: async (command) => (await postRaw(JSON.stringify(command))).json(),
  }
}
function vote({ data }) {
  return { kind: 'cast', reference: data.nextReference, turn: data.turn, round: data.round, sku: 'sun' }
}
test('only the bound voter port can submit certified typed effects, never another user or a different connection', async (t) => {
  const { urls, events, api, db, revoke } = await demo(t, { pkg })
  const origin = urls.seoyun
  const [a, peer, b, wall] = await Promise.all([
    open(t, origin),
    open(t, origin),
    open(t, urls.daon),
    open(t, urls.wall, '/wall'),
  ])
  assert.equal(wall.data.choice, 'none')
  assert.equal(wall.data.nextReference, 'none')
  const raw = JSON.stringify([a, peer, b, wall])
  for (const secret of [
    ...Object.values(api.galleryKeys),
    ...Object.values(db().Turns)
      .map((turn) => turn.Next)
      .filter((x) => x !== 'none'),
  ])
    assert.ok(!raw.includes(secret))
  const intent = vote(a),
    text = JSON.stringify(intent)
  assert.notEqual(intent.reference, peer.data.nextReference)
  assert.equal((await a.postRaw(text, a.session, urls.daon)).status, 403)
  assert.equal((await b.postRaw(text, a.session)).status, 403)
  assert.equal((await wall.postRaw(text)).status, 403)
  assert.equal((await a.postRaw(text.replace('"turn":1', '"turn":1,"turn":2'))).status, 400)
  for (const port of [b, peer]) assert.equal((await port.submit(intent)).code, 'FORBIDDEN')
  assert.equal((await a.submit({ ...intent, kind: 'finish' })).code, 'FORBIDDEN')
  for (const [key, value] of [
    ['sku', 1],
    ['turn', '1'],
    ['round', true],
    ['round', null],
    ['actor', 'daon'],
    ['seconds', 10],
  ]) {
    const result = await a.submit({ ...intent, [key]: value })
    assert.equal(result.code, 'INVALID_INPUT')
    assert.equal(result.path, '$.input.' + key)
  }
  assert.equal(db().Receipts.length, 0)
  assert.equal(events.filter((e) => e.type === 'request').length, 0)
  const src = await a.submit(intent)
  assert.equal(src.kind, 'result')
  assert.equal(src.data.choice, 'sun')
  assert.equal(src.reference, intent.reference)
  assert.equal((await wall.receive()).data.choice, 'none')
  assert.equal((await b.receive()).data.choice, 'none')
  assert.equal((await peer.receive()).data.choice, 'sun')
  const again = await a.submit(intent)
  assert.deepEqual(src, again)
  assert.deepEqual(await a.submit({ kind: 'status', reference: intent.reference }), src)
  assert.equal(db().Receipts.length, 1)
  assert.equal(db().Votes.seoyun, 'sun')
  assert.ok(!JSON.stringify(src).includes(db().Receipts[0].Intent.reference))
  revoke('seoyun')
  assert.equal((await a.postRaw(text)).status, 403)
  assert.equal(db().Receipts.length, 1)
})
test('WS effect protocol is distinct from UI; revocation erases its authority and expiry closes the source', async (t) => {
  const { urls, countPorts, db } = await demo(t, { pkg, ttl: 1500 })
  const origin = urls.seoyun,
    url = origin.replace('http', 'ws') + '/vote/facts/socket'
  for (const protocol of [undefined, 'relay.stream.2']) {
    const denied = new WebSocket(url, protocol ? [protocol] : [], { origin })
    denied.on('error', () => {})
    await assert.rejects(once(denied, 'open'), /403/)
  }
  const ws = new WebSocket(url, 'relay.gallery.1', { origin })
  t.after(() => ws.terminate())
  const received = []
  ws.on('message', (data) => received.push(JSON.parse(data.toString())))
  const awaitMessages = (n) => until(() => received.length >= n, 'worker API message ' + n)
  await awaitMessages(1)
  const a = received[0]
  const sec = await open(t, origin)
  const command = vote(a)
  assert.equal((await sec.postRaw(JSON.stringify(command), a.session)).status, 403)
  ws.send(JSON.stringify({ ...command, turn: '1' }))
  await awaitMessages(2)
  assert.equal(received[1].path, '$.input.turn')
  ws.send(JSON.stringify({ ...command, kind: 'timer', seconds: 30 }))
  await awaitMessages(3)
  assert.equal(received[2].code, 'FORBIDDEN')
  assert.equal(db().Receipts.length, 0)
  assert.equal(countPorts('seoyun'), 2)
  await until(() => countPorts('seoyun') === 0, 'both ports expired')
  assert.equal(received.at(-1).code, 'EXPIRED')
  assert.equal((await sec.receive()).code, 'EXPIRED')
})
