// Independent runs, not response replays. Each path starts a new Go database
// and new Rust instances. Compare visible permissions and rows, Rust phases,
// and the request payloads actually sent over HTTP. No data from fixture.mjs.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { engines } from '../../node/cores.mjs'
import { controllerRpc, submit } from '../../adapters/intents.mjs'
import { MCP_PROTOCOL } from '../../adapters/mcp.mjs'
import { startFolio } from '../../server/folio/site.mjs'
import { openTask } from '../../server/folio/session.mjs'
import { buildGo } from '../../server/folio/go.mjs'
import { stream } from './wire.mjs'
const bin = buildGo()

const commands = [
  ['market.adjust', { sku: 'blue', direction: 'add' }],
  ['market.adjust', { sku: 'sun', direction: 'add' }],
  ['market.review', {}],
  ['market.order', {}],
  ['social.publish', { body: ' 첫 주문입니다. ', sku: 'blue' }],
  ['social.like', { postId: 'p000005' }],
  ['social.comment', { postId: 'p000005', body: '잘 받았습니다.' }],
  ['social.sort', { popular: true }],
  ['pulse.pause', {}],
  ['market.cancel', { orderNumber: 'F000004' }],
  ['pulse.resume', {}],
]
const expectedHTTP = [
  'GET /store',
  'PUT /cart',
  'PUT /cart',
  'POST /orders',
  'GET /store/operations/$3',
  'GET /feed',
  'POST /posts',
  'PUT /posts/p000005/like',
  'POST /posts/p000005/comments',
  'GET /live?minutes=1',
  'POST /orders/F000004/cancel',
  'GET /live?minutes=1',
]
const names = { market: 'shop', pulse: 'live', social: 'feed' }

async function machine(c, client) {
  const rpc = controllerRpc(c)
  let id = 0
  const call = async (method, params) => {
    const out = await rpc({ jsonrpc: '2.0', id: ++id, method, params })
    assert.ok(!out.error && !out.result.isError)
    return out.result.structuredContent
  }
  if (client === 'mcp') {
    await call('initialize', {
      protocolVersion: MCP_PROTOCOL,
      clientInfo: { name: 'folio-check', version: '1' },
      capabilities: {},
    })
    await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' })
  }
  const read = () =>
    client === 'mcp' ? call('tools/call', { name: 'view_get', arguments: {} }) : c.getSnapshot()
  return {
    read,
    async send(action, input) {
      const before = await read()
      const command = { revision: before.revision, action, input }
      if (client === 'mcp') return call('tools/call', { name: 'view_send', arguments: command })
      if (client === 'cli') return submit(c, JSON.stringify(command))
      return c.send(
        before.actions.find((a) => a.action === action),
        input,
      )
    },
  }
}

// Epoch timestamps and random reference bytes are fresh in each process.
// Keep receipt equality, order, all scalar totals, and the sum of each series.
function snapshot(view) {
  assert.ok(view.revision && !view.busy && !view.code, view.code)
  const { rows, actions, columns } = structuredClone(view)
  const r = rows[0]
  if (r.points) {
    assert.equal(r.points.length, 60)
    assert.equal(r.points.at(-1).at, r.asOf)
    for (const [key, total] of [
      ['requests', 'requestCount'],
      ['amountKrw', 'revenueKrw'],
      ['orders', 'orderCount'],
      ['interactions', 'actionCount'],
    ]) {
      assert.equal(
        r.points.reduce((n, p) => n + p[key], 0),
        r[total],
      )
    }
    delete r.points
    delete r.asOf
  }
  for (const p of r.orders ?? []) delete p.placedAt
  for (const p of [...(r.posts ?? []), ...(r.comments ?? [])]) delete p.postedAt
  for (const e of r.recent ?? []) delete e.at
  return { rows, actions, columns }
}
async function exercise(target, client) {
  const dir = mkdtempSync(join(tmpdir(), 'folio-path-'))
  const steps = [],
    phases = [],
    requests = [],
    references = new Map(),
    channels = {},
    closers = []
  const pool = engines()
  function trace(e) {
    if (e.type === 'rust') phases.push([e.module, e.phase, e.sequence, e.action, e.code])
  }
  function intercept({ action, input, method, path, status, data }) {
    const body = structuredClone(input)
    if (body.reference) {
      const ref = body.reference
      if (!references.has(ref)) references.set(ref, '$' + (references.size + 1))
      body.reference = references.get(ref)
      path = path.replace(ref, () => body.reference)
    }
    requests.push({
      action,
      method,
      path,
      body,
      status,
      receiptMatches: !input.reference || input.reference === data.reference,
    })
    if (action === 'market.order') throw Error('discard committed reply once')
  }
  const opts = { target, clock: false, trace, intercept }
  const app = await startFolio({ file: join(dir, 'state.json'), bin, ...opts })
  async function open(module) {
    if (client === 'http') {
      const c = await stream(app.urls.seoyun, names[module])
      closers.push(c.close)
      return c
    }
    const o = await openTask({ ...opts, pool, api: app.api, hub: app.hub, module, actor: 'seoyun' })
    closers.push(o.close)
    return machine(o.controller, client)
  }
  try {
    const results = {}
    for (const [action, input] of commands) {
      const module = action.split('.')[0]
      if (!channels[module]) {
        channels[module] = await open(module)
        steps.push(snapshot(await channels[module].read()))
      }
      const frame = snapshot(await channels[module].send(action, input))
      steps.push(frame)
      results[action] = frame.rows[0]
    }
    // Values written independently of either transport or implementation.
    assert.equal(results['market.review'].totalKrw, 52000)
    assert.equal(results['market.order'].orders[0].amountKrw, 52000)
    assert.equal(results['market.order'].products[0].available, 83)
    assert.equal(results['market.order'].units, 0)
    assert.equal(results['social.sort'].comments[0].body, '잘 받았습니다.')
    assert.equal(results['social.sort'].posts[0].body, '첫 주문입니다.')
    assert.equal(results['social.sort'].posts[0].likes, 1)
    assert.equal(results['pulse.pause'].orderCount, 1)
    assert.equal(results['pulse.pause'].revenueKrw, 52000)
    assert.equal(results['pulse.pause'].actionCount, 3)
    assert.equal(results['pulse.resume'].revenueKrw, 0)
    assert.equal(results['pulse.resume'].sales[0].available, 84)
    assert.equal(results['market.cancel'].orders[0].stage, 'cancelled')
    assert.deepEqual(
      requests.map((e) => e.method + ' ' + e.path),
      expectedHTTP,
    )
    assert.ok(requests.every((r) => r.status === 200 && r.receiptMatches))
    assert.deepEqual(requests[3].body, { cartRevision: 3, dueKrw: 52000, reference: '$3' })
    assert.equal(requests[4].body.reference, '$3')
    return { steps, phases, requests }
  } finally {
    await Promise.all(closers.map((close) => close()))
    await app.close()
    pool.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
let baseline
const paths = []
for (const target of ['native', 'wasm'])
  for (const client of ['direct', 'cli', 'mcp', 'http']) {
    const result = await exercise(target, client)
    if (!baseline) baseline = result
    assert.deepEqual(result.phases, baseline.phases)
    assert.deepEqual(result.requests, baseline.requests)
    assert.deepEqual(result.steps, baseline.steps)
    paths.push(target + '/' + client)
  }
console.log(
  JSON.stringify({
    ok: true,
    paths,
    commands: commands.length,
    visibleFrames: baseline.steps.length,
    phases: baseline.phases,
    requests: baseline.requests,
  }),
)
