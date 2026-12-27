import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { active, engines, manifest } from '../node/cores.mjs'
import { createHost, serviceEffects } from '../runtime/host.mjs'
import { openController } from '../runtime/bind.mjs'
import { offerFor } from '../runtime/controller.mjs'
import { fixtures } from '../backend/router.mjs'
import { backend, noLeak } from './publication/harness.mjs'
import { startCatalogue } from '../server/catalogue.mjs'
import expected from './controller/expected.json' with { type: 'json' }
const input = { copies: 101, inks: 2 }
const act = (c, action) => offerFor(c, { action, revision: c.getSnapshot().revision })
const call = (c, action, input) => c.send(act(c, action), input)
const menu = (v) => v.actions.map((a) => a.action)
const select = (module, grants = [], scope = 'review') => ({ module, grants, scope })
function setup(t, target = 'native') {
  const pool = engines()
  const handles = []
  t.after(async () => {
    await Promise.all(handles.map((c) => c.close()))
    pool.close()
  })
  return async ({ scope, grants, module = 'press', readOnly, lang = 'ko', signal }, perform, observe) => {
    const f = fixtures(scope)
    const effects = []
    const transport = createHost({
      core: pool.create(target),
      observe,
      wait: async () => {},
      perform: (e, s) => {
        const request = { action: e.action, input: e.input }
        effects.push(request)
        return perform ? perform(e, s) : f.handle(request)
      },
    })
    const profile = { ...active, writes: !readOnly }
    const handle = await openController(transport, manifest, { scope, grants, module, profile, signal, lang })
    handles.push(handle)
    return { ...handle, effects }
  }
}

for (const target of ['native', 'wasm']) {
  for (const row of expected.rights) {
    test(target + ' disclosure and action are independent ' + JSON.stringify(row), async (t) => {
      const init = setup(t, target)
      const { controller: c, effects } = await init(row)
      const start = c.getSnapshot()
      assert.equal(start, c.getServerSnapshot())
      assert.deepEqual(menu(start), ['press.estimate'])
      assert.deepEqual(start.rows, [])
      const frames = []
      const off = c.subscribe(() => frames.push(c.getSnapshot()))
      const ready = await call(c, 'press.estimate', input)
      assert.equal(ready, c.getSnapshot())
      assert.deepEqual(ready.rows, [{ ...expected.first, ...(row.vendor ? { vendorId: 'a' } : {}) }])
      assert.deepEqual(
        ready.columns.map((c) => c.name),
        [...Object.keys(expected.first), ...(row.vendor ? ['vendorId'] : [])],
      )
      assert.deepEqual(
        ready.columns.map((c) => c.unit),
        [...expected.units, ...(row.vendor ? ['id'] : [])],
      )
      assert.ok(Object.isFrozen(ready.rows[0]))
      assert.throws(() => (ready.rows[0].totalKrw = 1))
      assert.deepEqual(menu(ready), row.save ? ['press.estimate', 'press.save'] : ['press.estimate'])
      assert.deepEqual(
        frames.map((v) => [v.busy, v.actions.length, v.rows.length]),
        [
          [true, 0, 0],
          [false, row.save ? 2 : 1, 1],
        ],
      )
      assert.deepEqual(effects, [{ action: 'press.estimate', input }])
      assert.doesNotMatch(
        JSON.stringify(frames),
        /reference|inventory|unitKrw|deliveryKrw|offers|scope|grant|generation|phase|stamp|ticket|pressReady/,
      )
      if (!row.vendor) assert.doesNotMatch(JSON.stringify(frames), /vendorId|공급사/)
      if (!row.save) assert.doesNotMatch(JSON.stringify(frames), /press.save|press.status|receiptId/)
      await assert.rejects(c.send(start.actions[0], input), { code: 'STALE_VIEW' })
      await assert.rejects(c.send({ ...ready.actions[0] }, input), { code: 'STALE_VIEW' })
      await assert.rejects(c.send(ready.actions[0], { ...input, scope: 'review' }), { code: 'INVALID_INPUT' })
      await assert.rejects(c.send(ready.actions[0], { ...input, grants: ['sourcing'] }), {
        code: 'INVALID_INPUT',
      })
      assert.equal(effects.length, 1)
      assert.equal(ready, c.getSnapshot())
      if (row.save) {
        const saved = await call(c, 'press.save')
        assert.deepEqual(saved.rows, [{ ...ready.rows[0], receiptId: 'job-1' }])
        assert.deepEqual(menu(saved), ['press.estimate', 'press.status'])
        await assert.rejects(c.send(ready.actions[1]), { code: 'STALE_VIEW' })
        assert.equal(effects.length, 2)
      } else assert.throws(() => act(c, 'press.save'), { code: 'NOT_ALLOWED' })
      off()
    })
  }
  test(target + ' module and grant binding guard the engine itself', async (t) => {
    const init = setup(t, target)
    for (const [scope, grants, code] of [
      ['public', ['sourcing'], 'NOT_ALLOWED'],
      ['review', ['x'], 'INVALID_INPUT'],
      ['review', ['owner', 'owner'], 'INVALID_INPUT'],
      ['review', [true], 'INVALID_INPUT'],
      ['review', null, 'INVALID_INPUT'],
    ]) {
      await assert.rejects(init({ scope, grants }), { code })
    }
    await assert.rejects(init(select('rates')), { code: 'NOT_ALLOWED' })
    const pool = engines(),
      core = pool.create(target)
    t.after(async () => {
      await core.close()
      pool.close()
    })
    const bind = {
      type: 'bind',
      wireId: manifest.wireId,
      generation: 'isolated',
      scope: 'review',
      profile: active,
      module: 'press',
      lang: 'ko',
      grants: [],
    }
    for (const bad of [
      { ...bind, lang: 'xx' },
      { ...bind, role: 'admin' },
      { ...bind, grants: 'owner' },
      { ...bind, wireId: null },
    ])
      assert.deepEqual(await core.exchange(bad), { error: 'INVALID_INPUT' })
    assert.deepEqual(await core.exchange({ ...bind, wireId: 'old' }), { error: 'INCOMPATIBLE' })
    const view = (await core.exchange(bind)).frame.view
    assert.deepEqual(view.actions, ['press.estimate'])
    const event = { type: 'dispatch', stamp: view.stamp }
    assert.deepEqual(await core.exchange({ ...event, action: 'rates.read', input: { vendorId: 'b' } }), {
      error: 'NOT_ALLOWED',
    })
    assert.deepEqual(await core.exchange({ ...bind, grants: ['owner'] }), { error: 'BUSY' })
    const { effect, view: pending } = (await core.exchange({ ...event, action: 'press.estimate', input }))
      .frame
    const response = fixtures('review').handle({ action: effect.action, input })
    const result = await core.exchange({
      type: 'settle',
      stamp: pending.stamp,
      ticket: effect.ticket,
      response,
    })
    assert.deepEqual(result.frame.view.rows, [expected.first])
    assert.deepEqual(
      await core.exchange({ ...event, stamp: result.frame.view.stamp, action: 'press.save', input: {} }),
      { error: 'NOT_ALLOWED' },
    )
  })
  test(target + ' permission change clears UI even when a service ignores cancellation', async (t) => {
    const init = setup(t, target),
      life = new AbortController()
    const barrier = Promise.withResolvers(),
      started = Promise.withResolvers()
    let i = 0
    const f = fixtures('review')
    const { controller: c } = await init(
      { ...select('press', ['sourcing']), signal: life.signal },
      async ({ action, input }) => {
        if (++i === 2) {
          started.resolve()
          await barrier.promise
        }
        return f.handle({ action, input })
      },
    )
    const ready = await call(c, 'press.estimate', input)
    const updates = []
    c.subscribe(() => updates.push(c.getSnapshot()))
    const wait = call(c, 'press.estimate', input)
    await started.promise
    life.abort()
    assert.equal(c.getSnapshot().code, 'FORBIDDEN')
    assert.deepEqual(c.getSnapshot().rows, [])
    assert.equal(c.getSnapshot(), c.getServerSnapshot())
    barrier.resolve()
    await assert.rejects(wait, { code: 'FORBIDDEN' })
    assert.equal(updates.length, 2)
    assert.doesNotMatch(JSON.stringify(updates), /vendorId/)
    await assert.rejects(c.send(ready.actions[0], input), { code: 'FORBIDDEN' })
    const later = await init(select('press', ['owner']))
    await assert.rejects(later.controller.send(ready.actions[0], input), { code: 'STALE_VIEW' })
  })
  test(target + ' list items, local undo, booking and vote require no renderer decisions', async (t) => {
    const init = setup(t, target)
    const pub = (await init(select('supply', [], 'public'))).controller
    const compare = await call(pub, 'supply.compare', { itemId: 'blue', quantity: 2 })
    assert.deepEqual(compare.rows, [
      { itemId: 'blue', quantity: 2, totalKrw: 3300 },
      { itemId: 'blue', quantity: 2, totalKrw: 3300 },
    ])
    assert.doesNotMatch(JSON.stringify(compare), /vendorId/)
    const resize = await call(pub, 'supply.resize', { quantity: 3 })
    assert.deepEqual(
      resize.rows.map((r) => r.totalKrw),
      [4300, 4700],
    )
    const book = (await init(select('booking', ['owner']))).controller
    const id = { workshopId: 'ws-7' }
    const prepared = await call(book, 'reservation.prepare', { ...id, quantity: 1 })
    assert.ok(menu(prepared).includes('reservation.confirm'))
    assert.equal(prepared.rows[0].quantity, 1)
    assert.equal(prepared.rows[0].outcome, 'proposed')
    assert.doesNotMatch(
      JSON.stringify(prepared),
      /operationId|proposalId|checkedAt|remainingSeats|resourceVersion/,
    )
    const confirmed = await call(book, 'reservation.confirm')
    assert.deepEqual(menu(confirmed), ['reservation.status'])
    assert.equal(confirmed.rows[0].outcome, 'booked')
    assert.equal(confirmed.rows[0].quantity, 1)
    assert.doesNotMatch(
      JSON.stringify(confirmed),
      /operationId|proposalId|checkedAt|remainingSeats|resourceVersion/,
    )
    const inspect = (await init(select('booking', ['seats']))).controller
    const inspected = await call(inspect, 'workshop.read', id)
    assert.equal(inspected.rows[0].remainingSeats, 1)
    assert.doesNotMatch(JSON.stringify(inspected.rows), /outcome|quantity/)
    assert.deepEqual(menu(inspected), ['workshop.read'])
    const vote = (await init(select('vote', ['owner']))).controller
    const choice = await call(vote, 'vote.select', { pollId: 'open', candidateId: 'blue' })
    assert.deepEqual(menu(choice), ['vote.select', 'vote.submit'])
    assert.equal((await call(vote, 'vote.submit')).rows[0].remaining, 0)
    const edition = (await init(select('edition', [], 'public'))).controller
    const quote = await call(edition, 'edition.quote', input)
    assert.deepEqual(menu(quote), ['edition.quote'])
    await call(edition, 'edition.quote', { copies: 2, inks: 1 })
    const restored = await call(edition, 'edition.undo')
    assert.deepEqual(restored.rows, quote.rows)
    assert.deepEqual(menu(restored), ['edition.quote'])
  })
}

import { listen } from '../publication/http.mjs'
import { site } from '../publication/site.mjs'
import { openPublished } from '../adapters/published.mjs'
const effectsFor = ({ url, key }) => serviceEffects(url, { authorization: 'Bearer ' + key })

for (const target of ['native', 'wasm']) {
  test(
    target + ' real transactions refresh only the approved public read, even with a lost write response',
    async (t) => {
      const b = await backend(t)
      const owner = await startCatalogue({ file: b.file, scope: 'review' })
      t.after(owner.close)
      const request = await listen((origin) => site(b.plan, b.source, { mode: 'request', origin }))
      const frozen = await listen((origin) => site(b.plan, b.source, { mode: 'static', origin }))
      t.after(request.close)
      t.after(frozen.close)
      const page = await openPublished(request.url + '/print/')
      t.after(page.close)
      const before = page.controller.getSnapshot()
      assert.deepEqual(before.rows, [expected.first, expected.next])
      assert.deepEqual(menu(before), [])
      const frozenDoc = await (await fetch(frozen.url + '/print/document.json')).json()
      const events = [],
        invalidations = []
      page.controller.subscribe(() => events.push(page.controller.getSnapshot()))
      const pricing = await startCatalogue({
        file: b.file,
        scope: 'review',
        purpose: 'pricing',
        onChange() {
          invalidations.push(page.invalidate())
        },
        afterCommit(res) {
          res.destroy()
        },
      })
      t.after(pricing.close)
      const init = setup(t, target)
      const own = (await init(select('press', ['owner']), effectsFor(owner.connection))).controller
      const offer = await call(own, 'press.estimate', { copies: 201, inks: 2 })
      assert.deepEqual(offer.rows, [expected.next])
      assert.deepEqual(offer.columns, before.columns)
      const saved = await call(own, 'press.save')
      assert.match(saved.rows[0].receiptId, /^[a-f0-9-]{36}$/)
      assert.equal(await page.refresh(), before)
      assert.equal(invalidations.length, 0)
      assert.equal(events.length, 0)
      await assert.rejects(page.controller.send(offer.actions[1]), { code: 'STALE_VIEW' })
      const editor = await init(select('rates', ['pricing']), effectsFor(pricing.connection))
      const rival = await init(select('rates', ['pricing']), effectsFor(pricing.connection))
      const pending = await call(own, 'press.estimate', { copies: 201, inks: 2 })
      const key = { vendorId: 'b' }
      const beforePrice = await call(editor.controller, 'rates.read', key)
      assert.deepEqual(beforePrice.rows, [{ vendorId: 'b', unitKrw: 1000 }])
      await call(rival.controller, 'rates.read', key)
      for (const unauthorized of [owner, b.service]) {
        await assert.rejects(
          effectsFor(unauthorized.connection)(
            { action: 'rates.read', input: key },
            new AbortController().signal,
          ),
          { code: 'FORBIDDEN' },
        )
      }
      await assert.rejects(
        effectsFor(pricing.connection)({ action: 'press.estimate', input }, new AbortController().signal),
        { code: 'FORBIDDEN' },
      )
      const changed = await call(editor.controller, 'rates.change', { unitKrw: 1100 })
      assert.deepEqual(changed.rows, [{ vendorId: 'b', unitKrw: 1100 }])
      assert.deepEqual(
        editor.effects.map((e) => e.action),
        ['rates.read', 'rates.change', 'rates.status'],
      )
      const conflict = await call(rival.controller, 'rates.change', { unitKrw: 1300 })
      assert.equal(conflict.code, 'STALE_RESOURCE')
      const outdated = await own.send(pending.actions.find((a) => a.action === 'press.save'))
      assert.equal(outdated.code, 'STALE_RESOURCE')
      assert.deepEqual(outdated.rows, [])
      assert.equal(invalidations.length, 1)
      const fresh = await invalidations[0]
      assert.equal(events.length, 1)
      assert.equal(events[0], fresh)
      assert.notEqual(fresh.revision, before.revision)
      assert.deepEqual(fresh.rows, [expected.first, expected.after])
      assert.deepEqual((await call(own, 'press.estimate', { copies: 201, inks: 2 })).rows, [expected.after])
      assert.equal(await page.refresh(), fresh)
      for (const lang of ['', '/en']) {
        const path = request.url + lang + '/print/'
        const html = await (await fetch(path)).text()
        const json = await (
          await fetch(path + 'document.json', { headers: { 'User-Agent': 'Googlebot' } })
        ).json()
        noLeak(html, [saved.rows[0].receiptId, pricing.connection.key, 'rates.', 'press.save'])
        noLeak(JSON.stringify(json), [saved.rows[0].receiptId])
        assert.match(html, /28,360/)
        assert.deepEqual(json.rows, fresh.rows)
      }
      assert.deepEqual(await (await fetch(frozen.url + '/print/document.json')).json(), frozenDoc)
      const db = new DatabaseSync(b.file, { readOnly: true })
      try {
        assert.equal(db.prepare('SELECT count(*) AS n FROM saved').get().n, 1)
        assert.equal(db.prepare('SELECT count(*) AS n FROM changed').get().n, 1)
        assert.equal(db.prepare('SELECT revision FROM pricebook').get().revision, 2)
      } finally {
        db.close()
      }
      await b.stop()
      await assert.rejects(page.invalidate(), { code: 'READ_UNAVAILABLE' })
      assert.equal(page.controller.getSnapshot(), fresh)
      assert.equal(events.length, 1)
    },
  )
}

import { submit, controllerRpc } from '../adapters/intents.mjs'
import { MCP_PROTOCOL } from '../adapters/mcp.mjs'
import { checkViews } from '../node/views.mjs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'

test('compare independently opened adapters, every presented frame, transition, service request and outcome', async () => {
  const result = await checkViews(undefined, ['native', 'wasm'])
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.ok(result.cases >= 42)
  assert.equal(result.runs, result.cases * 6)
})

test('the JSONL and stdio entry points bind write intents to one task and one revision', async (t) => {
  function start(mcp) {
    const child = spawn('./kkwari', [
      'view',
      'press',
      '--scope',
      'review',
      '--grant',
      'owner',
      ...(mcp ? ['--mcp'] : []),
    ])
    const exit = once(child, 'exit')
    t.after(() => {
      if (child.exitCode === null) child.kill()
    })
    child.stderr.on('data', (data) => {
      assert.fail(data.toString())
    })
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
    let id = 0
    const read = async () => JSON.parse((await lines.next()).value)
    const put = (payload) => child.stdin.write(JSON.stringify(payload) + '\n')
    async function rpc(method, params) {
      put({ jsonrpc: '2.0', id: ++id, method, params })
      return (await read()).result
    }
    async function next(msg) {
      if (!mcp) {
        if (msg) put(msg)
        return read()
      }
      const result = await rpc('tools/call', { name: msg ? 'view_send' : 'view_get', arguments: msg ?? {} })
      assert.equal(result.content[0].text, JSON.stringify(result.structuredContent))
      return result.structuredContent
    }
    return {
      put,
      rpc,
      next,
      async end() {
        child.stdin.end()
        return (await exit)[0]
      },
    }
  }
  const cli = start(false),
    mcp = start(true)
  const first = await cli.next()
  const init = await mcp.rpc('initialize', {
    protocolVersion: MCP_PROTOCOL,
    clientInfo: { name: 'test', version: '1' },
    capabilities: {},
  })
  assert.equal(init.protocolVersion, MCP_PROTOCOL)
  mcp.put({ jsonrpc: '2.0', method: 'notifications/initialized' })
  assert.deepEqual(
    (await mcp.rpc('tools/list')).tools.map((c) => c.name),
    ['view_get', 'view_send'],
  )
  const second = await mcp.next()
  const estimate = (revision) => ({ action: 'press.estimate', input, revision })
  const ready = await cli.next(estimate(first.revision)),
    parallel = await mcp.next(estimate(second.revision))
  assert.deepEqual(ready.rows, parallel.rows)
  assert.notEqual(ready.revision, parallel.revision)
  const save = { action: 'press.save', input: {}, revision: ready.revision }
  assert.deepEqual(await mcp.next(save), { error: { code: 'STALE_VIEW' } })
  const one = await cli.next(save)
  const two = await mcp.next({ ...save, revision: parallel.revision })
  assert.equal(one.rows[0].receiptId, 'job-1')
  assert.deepEqual(one.rows, two.rows)
  assert.doesNotMatch(JSON.stringify(two), /vendorId|sourcing|profile/)
  assert.deepEqual(await cli.next(save), { error: { code: 'STALE_VIEW' } })
  assert.equal(await cli.end(), 1)
  assert.equal(await mcp.end(), 0)
})

test('strict byte validation, client metadata and obsolete offers cannot issue effects', async (t) => {
  const { controller: c, effects } = await setup(t)(select('press', ['owner']))
  const rpc = controllerRpc(c)
  const init = await rpc({
    id: 1,
    jsonrpc: '2.0',
    method: 'initialize',
    params: {
      protocolVersion: MCP_PROTOCOL,
      clientInfo: { name: 'pricing', version: '1' },
      grants: ['sourcing'],
    },
  })
  assert.equal(init.result.capabilities.tools.listChanged, false)
  await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' })
  const estimate = { revision: c.getSnapshot().revision, action: 'press.estimate', input }
  const raw = JSON.stringify(estimate)
  for (const [msg, code] of [
    [raw.replace(':101', ':"101"'), 'INVALID_TYPE'],
    [raw.replace(':101', ':101,"copies":50'), 'DUPLICATE_KEY'],
    [JSON.stringify({ ...estimate, form: 'false' }), 'INVALID_TYPE'],
    [JSON.stringify({ ...estimate, grants: ['sourcing'] }), 'UNKNOWN_FIELD'],
    [
      JSON.stringify({
        ...estimate,
        form: true,
        input: [
          ['copies', '01'],
          ['inks', '2'],
        ],
      }),
      'INVALID_FORMAT',
    ],
    [JSON.stringify({ ...estimate, action: 'press.save', input: {} }), 'NOT_ALLOWED'],
  ])
    await assert.rejects(submit(c, msg), { code })
  assert.equal(effects.length, 0)
  const ready = await submit(c, raw)
  assert.deepEqual(ready.rows, [expected.first])
  const old = { revision: ready.revision, action: 'press.save', input: {} }
  await submit(c, JSON.stringify({ ...estimate, revision: ready.revision, input: { copies: 201, inks: 2 } }))
  const res = await rpc({
    id: 2,
    jsonrpc: '2.0',
    method: 'tools/call',
    params: { name: 'view_send', arguments: old },
  })
  assert.equal(res.result.structuredContent.error.code, 'STALE_VIEW')
  assert.deepEqual(
    effects.map((e) => e.action),
    ['press.estimate', 'press.estimate'],
  )
})

for (const target of ['native', 'wasm']) {
  const change = (revision) => ({ source: 'pricebook', revision })
  test(
    target + ' host facts retract only obsolete offers, keep receipts and reject ill-typed changes',
    async (t) => {
      const init = setup(t, target)
      const live = await init(select('press', ['owner']))
      const c = live.controller
      const ready = await call(c, 'press.estimate', input)
      assert.ok(!('invalidate' in c))
      for (const event of [
        change(0),
        change(-1),
        change('2'),
        change(true),
        change(1.1),
        change(null),
        change(4294967296),
        { ...change(2), vendorId: 'b' },
      ]) {
        await assert.rejects(live.invalidate(event), { code: 'INVALID_INPUT' })
      }
      await assert.rejects(live.invalidate({ source: 'unknown', revision: 2 }), { code: 'NOT_ALLOWED' })
      assert.equal(c.getSnapshot(), ready)
      await live.invalidate(change(1))
      assert.equal(c.getSnapshot(), ready)
      await live.invalidate(change(3))
      const expired = c.getSnapshot()
      assert.equal(expired.code, 'STALE_RESOURCE')
      assert.deepEqual(expired.rows, [])
      assert.deepEqual(menu(expired), ['press.estimate'])
      await assert.rejects(c.send(ready.actions[1]), { code: 'STALE_VIEW' })
      await live.invalidate(change(3))
      await live.invalidate(change(2))
      assert.equal(c.getSnapshot(), expired)
      assert.equal(live.effects.length, 1)
      const second = await init(select('press', ['owner']))
      await call(second.controller, 'press.estimate', input)
      const receipt = await call(second.controller, 'press.save')
      await second.invalidate(change(2))
      assert.equal(second.controller.getSnapshot(), receipt)
      assert.deepEqual(menu(receipt), ['press.estimate', 'press.status'])
      const ed = await init(select('rates', ['pricing']))
      await call(ed.controller, 'rates.read', { vendorId: 'b' })
      await ed.invalidate(change(2))
      assert.deepEqual(menu(ed.controller.getSnapshot()), ['rates.read'])
      assert.equal(ed.controller.getSnapshot().code, 'STALE_RESOURCE')
    },
  )
  test(
    target + ' out-of-order change during a read withholds a stale reply even from subscribers',
    async (t) => {
      const init = setup(t, target)
      const started = Promise.withResolvers(),
        release = Promise.withResolvers()
      let n = 0
      const f = fixtures('review')
      const live = await init(select('press', ['owner']), async ({ action, input }) => {
        const response = f.handle({ action, input })
        if (++n === 1) {
          started.resolve()
          await release.promise
        }
        response.data.revision = n
        return response
      })
      const c = live.controller,
        frames = []
      c.subscribe(() => frames.push(c.getSnapshot()))
      const read = call(c, 'press.estimate', input)
      await started.promise
      // Every acknowledged update must already be reflected in the observable
      // snapshot, even if another message arrived in the same batch.
      const changes = [3, 2].map((revision) =>
        live.invalidate(change(revision)).then(() => {
          assert.equal(c.getSnapshot().code, 'STALE_RESOURCE')
        }),
      )
      release.resolve()
      const [ended] = await Promise.all([read, ...changes])
      assert.equal(ended.code, 'STALE_RESOURCE')
      assert.equal((await call(c, 'press.estimate', input)).code, 'STALE_RESOURCE')
      assert.ok(frames.length >= 2)
      assert.ok(frames.every((v) => !v.rows.length && !menu(v).includes('press.save')))
      const fresh = await call(c, 'press.estimate', input)
      assert.deepEqual(fresh.rows, [expected.first])
      assert.deepEqual(menu(fresh), ['press.estimate', 'press.save'])
      assert.deepEqual(
        live.effects.map((e) => e.action),
        Array(3).fill('press.estimate'),
      )
    },
  )
}

for (const target of ['native', 'wasm']) {
  test(
    target + ' confirmed rate edits rotate the reference, revoke stale controls and expire old receipts',
    async (t) => {
      const init = setup(t, target)
      const normal = await init(select('rates', ['pricing']))
      const { controller: c, effects } = normal
      const original = await call(c, 'rates.read', { vendorId: 'b' })
      const frames = []
      c.subscribe(() => frames.push(c.getSnapshot()))
      const current = await call(c, 'rates.change', { unitKrw: 1100 })
      await assert.rejects(c.send(original.actions[1], { unitKrw: 1300 }), { code: 'STALE_VIEW' })
      await call(c, 'rates.change', { unitKrw: 1200 })
      assert.deepEqual(
        effects.map((e) => [e.action, e.input.reference]),
        [
          ['rates.read', undefined],
          ['rates.change', 'change-1'],
          ['rates.change', 'change-2'],
        ],
      )
      assert.deepEqual(
        frames.map((v) => [v.busy, v.actions.length, v.rows[0]?.unitKrw]),
        [
          [true, 0, 1000],
          [false, 2, 1100],
          [true, 0, 1100],
          [false, 2, 1200],
        ],
      )
      assert.doesNotMatch(JSON.stringify(current), /nextReference|change-[0-9]/)
      await normal.invalidate({ source: 'pricebook', revision: 2 })
      assert.equal(c.getSnapshot().rows[0].unitKrw, 1200)
      await normal.invalidate({ source: 'pricebook', revision: 4 })
      assert.equal(c.getSnapshot().code, 'STALE_RESOURCE')
      assert.deepEqual(c.getSnapshot().rows, [])
      const server = fixtures('review')
      const historical = await init(select('rates', ['pricing']), (e) => {
        const reply = server.handle({ action: e.action, input: e.input })
        return e.action === 'rates.change' ? { kind: 'failure', code: 'TRANSPORT' } : reply
      })
      await call(historical.controller, 'rates.read', { vendorId: 'b' })
      const recovered = await call(historical.controller, 'rates.change', { unitKrw: 1100 })
      assert.deepEqual(menu(recovered), ['rates.read'])
      await historical.invalidate({ source: 'pricebook', revision: 3 })
      assert.equal(historical.controller.getSnapshot().code, 'STALE_RESOURCE')
      assert.deepEqual(historical.controller.getSnapshot().rows, [])
    },
  )
}

for (const target of ['native', 'wasm']) {
  test(
    target +
      ' observer can immediately use the newly advertised press quote while duplicate submissions stay blocked',
    async (t) => {
      const init = setup(t, target)
      const { controller: c, effects } = await init(select('press', ['owner']))
      let second
      const seen = []
      c.watch((v) => {
        if (v.rows[0]?.totalKrw === expected.first.totalKrw && !v.busy && !second) {
          second = c.send(
            v.actions.find((a) => a.action === 'press.estimate'),
            { copies: 201, inks: 2 },
          )
        }
      })
      c.watch((v) => {
        if (!v.busy && v.rows[0]) seen.push(v.rows[0].totalKrw)
      })
      const offered = act(c, 'press.estimate')
      const cmd = c.send(offered, input)
      await assert.rejects(c.send(offered, input), { code: 'BUSY' })
      const result = await cmd
      assert.equal(result.rows[0].totalKrw, expected.first.totalKrw)
      const next = await second
      assert.deepEqual(seen, [19060, 28060])
      assert.equal(next.rows[0].totalKrw, 28060)
      assert.equal(c.getSnapshot(), next)
      assert.equal(c.isCurrent(result), false)
      assert.equal(c.isCurrent(next), true)
      assert.deepEqual(
        effects.map((e) => e.input.copies),
        [101, 201],
      )
    },
  )
}
