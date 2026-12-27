// A/B/C comparison. All arms use the same calculation, server fixture,
// review scope and inputs. B+ deliberately gets a correctly written, central
// host policy and a command gate. It is an alternative, not a dummy bypass.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { active, common, engines, manifest } from '../node/cores.mjs'
import { openLab } from '../node/lab.mjs'
import { fixtures } from '../backend/router.mjs'
import { createHost, KkwariError } from '../runtime/host.mjs'
import { openController } from '../runtime/bind.mjs'
import { offerFor } from '../runtime/controller.mjs'
import { checkViews } from '../node/views.mjs'
import { distribution, machine } from './stats.mjs'
import { validate } from '../node/guard.mjs'
const expected = validate('view.cases/press', readFileSync('tests/controller/press.json')).filter(
  (r) => r.case === 'read',
)
assert.equal(expected.length, 7)
const ids = ['A', 'B', 'B+', 'C']
const pool = engines()
const estimate = { copies: 101, inks: 2 }
const basic = ['copies', 'inks', 'sheets', 'impressions', 'packs', 'printKrw', 'inkKrw', 'totalKrw']
// This host policy is intentionally external to the new module declaration.
const allowed = (name, grants) =>
  name === 'press.estimate' || (grants.includes('owner') && ['press.save', 'press.status'].includes(name))
const labels = Object.fromEntries(
  manifest.modules.press.view.columns.map((c) => [
    c.path.split('.').at(-1),
    { name: c.path.split('.').at(-1), unit: c.unit, label: c.ko },
  ]),
)
const descriptors = new Map(
  manifest.commands
    .filter((c) => c.module === 'press')
    .map(({ action, description, inputSchema, access }) => [
      action,
      { action, description, inputSchema, access },
    ]),
)
function project(mode, raw, grants) {
  const view = common(raw)
  if (mode === 'A') return view
  if (mode === 'B') return { rows: [view.estimate], actions: view.actions }
  const fields = grants.includes('sourcing') ? [...basic, 'vendorId'] : basic
  const row = Object.fromEntries(fields.map((k) => [k, view.estimate[k]]))
  if (grants.includes('owner') && view.receiptId) row.receiptId = view.receiptId
  const actions = view.actions
    .filter((name) => allowed(name, grants))
    .map((name) => ({ ...descriptors.get(name) }))
  return {
    protocol: 'relay.view/1',
    revision: raw.stamp.generation + '.' + raw.stamp.revision,
    lang: 'ko',
    columns: Object.keys(row).map((name) => labels[name]),
    rows: [row],
    busy: false,
    actions,
  }
}
async function open(mode, target, { scope, grants, readOnly = false }) {
  const profile = { ...active, writes: !readOnly }
  if (mode === 'C') {
    const f = fixtures(scope)
    const host = createHost({
      core: pool.create(target),
      perform: ({ action, input }) => f.handle({ action, input }),
    })
    const { controller: c, close } = await openController(host, manifest, {
      module: 'press',
      scope,
      profile,
      grants,
    })
    return {
      close,
      call(action, input = {}) {
        return c.send(offerFor(c, { revision: c.getSnapshot().revision, action }), input)
      },
    }
  }
  const { session } = await openLab(pool, { target, scope, profile })
  return {
    close: session.close,
    async call(action, input = {}) {
      if (mode === 'B+' && !allowed(action, grants)) throw new KkwariError('NOT_ALLOWED')
      return project(mode, await session.dispatch(action, input), grants)
    },
  }
}
function values(view) {
  const actions = view.actions.map((o) => (typeof o === 'string' ? o : o.action))
  return { row: view.rows?.[0] ?? view.estimate, actions }
}
async function score(mode, target) {
  const cases = []
  for (const [i, row] of expected.entries()) {
    const app = await open(mode, target, row)
    try {
      const view = await app.call('press.estimate', estimate)
      const { row: result, actions } = values(view)
      if (mode === 'C') {
        const control = await open('B+', target, row)
        try {
          const alternative = await control.call('press.estimate', estimate)
          assert.deepEqual({ ...view, revision: null }, { ...alternative, revision: null })
        } finally {
          await control.close()
        }
      }
      assert.equal(result.totalKrw, 19060)
      const fields = Object.keys(result)
      const columns = view.columns?.map((c) => c.name) ?? fields
      const matches = (actual, required) =>
        actual.length === required.length && actual.every((v) => required.includes(v))
      const display = matches(fields, row.fields) && matches(columns, row.fields)
      const offers = matches(actions, row.actions)
      let write
      try {
        await app.call('press.save')
        write = true
      } catch (e) {
        assert.equal(e.code, 'NOT_ALLOWED')
        write = false
      }
      const gate = write === row.actions.includes('press.save')
      cases.push({ index: i, display, offers, gate, ok: display && offers && gate })
    } finally {
      await app.close()
    }
  }
  return { passed: cases.filter((c) => c.ok).length, total: cases.length, cases }
}
async function cost(target) {
  const runs = 250,
    warmup = 40
  const subject = { scope: 'review', grants: ['owner'] }
  const apps = {},
    times = {},
    bytes = {}
  try {
    for (const mode of ids) {
      apps[mode] = await open(mode, target, subject)
      times[mode] = []
    }
    for (let i = 0; i < runs + warmup; i++) {
      // Rotate the first arm. Exclude engine creation. Include rendering data
      // preparation. B+ and C have identical settled metadata. Only C handles live updates.
      for (let j = 0; j < ids.length; j++) {
        const mode = ids[(i + j) % ids.length]
        const start = performance.now()
        const view = await apps[mode].call('press.estimate', estimate)
        const duration = performance.now() - start
        if (i >= warmup) times[mode].push(duration * 1000)
        assert.equal(values(view).row.totalKrw, 19060)
        bytes[mode] = Buffer.byteLength(JSON.stringify(view))
      }
    }
    return {
      warmup,
      unit: 'microseconds',
      samples: runs,
      latency: Object.fromEntries(ids.map((id) => [id, distribution(times[id])])),
      responseBytes: bytes,
    }
  } finally {
    for (const app of Object.values(apps)) await app.close()
  }
}
try {
  const report = {
    machine: machine(),
    date: new Date(),
    reference: 'relay-publication-v1',
    method:
      'A uses the retained trusted open/common command boundary. B reshapes only. B+ adds a host policy and command gate. C uses one Rust binding. Personal quote, local fixture, no network. B+ and C compare the complete settled result except the instance revision. A/B omit descriptions, labels and schemas. Only C includes the live update path. Not an end-to-end speed comparison.',
    targets: {},
  }
  for (const target of ['native', 'wasm']) {
    const scores = {}
    for (const mode of ids) scores[mode] = await score(mode, target)
    assert.deepEqual(
      ids.map((mode) => scores[mode].passed),
      [2, 2, 7, 7],
    )
    report.targets[target] = { scores, cost: await cost(target) }
  }
  report.cross = await checkViews(undefined, ['native', 'wasm'])
  assert.equal(report.cross.ok, true, JSON.stringify(report.cross))
  console.log(JSON.stringify({ ...report, ok: true }))
} finally {
  pool.close()
}
