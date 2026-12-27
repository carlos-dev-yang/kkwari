// The observer runs in another language with no npm imports, injected
// state, browser or connection to the Go service.
import assert from 'node:assert/strict'
import test from 'node:test'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { demo, until, row } from './helper.mjs'

const path = 'examples/gallery/observe.py'
const python = process.env.KKWARI_PYTHON ?? 'python3'
test('A Python SSE reader and a Python submission agree with a separate WebSocket view', async (t) => {
  const { urls, connect, events, db } = await demo(t)
  const wall = await connect('wall', 'ws')
  const child = spawn(python, ['-B', path, urls.wall + '/wall', '--take', '2'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const closed = once(child, 'close')
  t.after(() => {
    if (child.exitCode == null) child.kill()
  })
  const it = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const first = JSON.parse((await it.next()).value)
  assert.equal(first.kind, 'view')
  assert.deepEqual(first.view.rows, wall.getSnapshot().rows)
  assert.equal(first.view.rows[0].total, 0)
  const { stdout } = await promisify(execFile)(
    python,
    ['-B', path, urls.seoyun + '/vote', '--cast', 'blue'],
    { timeout: 8000 },
  )
  const sent = stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.equal(sent[0].view.rows[0].choice, 'none')
  const receipt = sent.at(-1)
  assert.equal(receipt.kind, 'result')
  assert.equal(receipt.call, 1)
  assert.equal(receipt.view.rows[0].choice, 'blue')
  assert.equal(receipt.view.rows[0].total, 1)
  assert.equal(sent.find((f) => f.seq === receipt.at).view.rows[0].choice, 'blue')
  await until(() => row(wall).total === 1, 'public tally')
  const second = JSON.parse((await it.next()).value)
  assert.deepEqual(second.view.rows, wall.getSnapshot().rows)
  assert.ok(!Object.hasOwn(second.view.rows[0], 'choice'))
  assert.equal((await closed)[0], 0)
  assert.equal(db().Receipts.length, 1)
  await assert.rejects(
    promisify(execFile)(python, ['-B', path, urls.wall + '/wall', '--cast', 'coast'], { timeout: 8000 }),
    (e) => e.stderr.includes('NOT_ALLOWED'),
  )
  assert.equal(events.filter((e) => e.type === 'request').length, 1)
  assert.doesNotMatch(stdout, /Bearer |nextReference|"id"\s*:\s*"[-0-9a-f]{36}"/)
})

test('Python treats a late receipt as a result, with the newest accepted screen remaining separate', async (t) => {
  let waiting = false
  const gate = Promise.withResolvers()
  const { urls, connect, db } = await demo(t, {
    beforeResult: (actor) => {
      if (actor === 'seoyun') {
        waiting = true
        return gate.promise
      }
    },
  })
  const b = await connect('daon', 'ws')
  const c = await connect('seoyeon', 'sse')
  const cast = (controller, sku) =>
    controller.send(
      controller.getSnapshot().actions.find((a) => a.action === 'gallery.cast'),
      { sku },
    )
  await cast(b, 'coast')
  const client = spawn(python, ['-B', path, urls.seoyun + '/vote', '--cast', 'blue'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 10000,
  })
  const done = once(client, 'close')
  t.after(() => {
    if (client.exitCode == null) client.kill()
  })
  const lines = []
  createInterface({ input: client.stdout }).on('line', (s) => lines.push(JSON.parse(s)))
  try {
    await until(() => waiting, 'Python command committed')
    await cast(c, 'blue')
    await until(() => row(b)?.total === 3, 'third participant')
    // A browser-independent witness of the actual Python view is required
    // before releasing the older settlement (scheduling alone is insufficient).
    await until(() => lines.at(-1)?.view.rows[0]?.total === 3, 'third vote in Python')
  } finally {
    gate.resolve()
  }
  assert.equal((await done)[0], 0)
  assert.equal(lines.at(-1).kind, 'result')
  assert.equal(lines.at(-2).kind, 'view')
  assert.equal(lines.at(-2).view.rows[0].total, 3)
  assert.equal(lines.at(-1).view.rows[0].total, 2)
  assert.equal(db().Receipts.length, 3)
})

test('Python refuses injected payloads, references to pings, forged marks and loose JSON types', async () => {
  const audit = String.raw`
from io import BytesIO
from kkwari_stream import Stream, event
import json
url = "http://127.0.0.1:4510/vote"
def frame(n, **parts):
    return dict(protocol="relay.stream/2", seq=n, id="task", **parts)
def sample(n):
    return dict(protocol="relay.view/1",lang="ko",busy=False,revision="v."+str(n),columns=[],
        rows=[{"total":n}],actions=[dict(action="gallery.cast",access="write")])
ping = frame(2,kind="ping")
marked = frame(3,kind="view",view=sample(2),settles=1)
update = frame(4,kind="view",view=sample(3))
result = frame(5,kind="result",call=1,at=3)
bad = [
 [ping, marked, update, dict(result,view=sample(999))],
 [ping, marked, update, dict(result,at=2)],
 [ping, marked, update, dict(result,at=4)],
 [ping, marked, dict(update,settles=1)],
 [ping, dict(marked, settles=True)], [ping,dict(marked,settles=2)],
 [ping, dict(marked, view=dict(sample(2),busy=True))],
 [ping, marked, frame(4,kind="rejected",call=1,code="STALE_VIEW")],
 [dict(ping,seq=True)], [dict(ping,extra=1)],
 [ping,dict(marked,view=dict(sample(2),rows=[42]))],
 [ping,dict(marked,view=dict(sample(2),actions=[dict(action="a",access="admin")]))],
]
for frames in bad:
    s=Stream(url)
    s.accept("task/1",frame(1,kind="view",view=sample(1)))
    s.call=s.pending=1
    try:
        for p in frames: s.accept("task/"+str(p["seq"]),p)
    except ValueError:
        continue
    raise AssertionError(frames)
for raw in ['{"a":-0}', '{"a":1e0}', '{"a":true,"a":false}', '{"a":"\\ud800"}']:
    try:
        event(BytesIO(("id: t/1\ndata: "+raw+"\n\n").encode()))
    except ValueError:
        continue
    raise AssertionError(raw)
print(len(bad))
`
  const out = await promisify(execFile)(python, ['-B', '-c', audit], {
    cwd: 'examples/gallery',
    timeout: 5000,
  })
  assert.equal(out.stdout.trim(), '12')
})
