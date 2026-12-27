// Vary source count and shipped module count independently. Only a private
// checkout is edited. Compiling more packages does not make them routable.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { disposable } from '../disposable.mjs'
import { baseline, catalogueProbe, startCost } from './cost-run.mjs'
import { fingerprint } from './fingerprint.mjs'

const finish = startCost('growth')
const lab = disposable()
const author = catalogueProbe(lab)
const directory = join(lab.dir, 'engine/features')
const original = readdirSync(directory, { withFileTypes: true }).filter(
  (f) => f.isDirectory() && !f.name.startsWith('.'),
).length
const extra = []
const report = { source: [], packages: [] }
const ok = (r) => {
  assert.equal(r.status, 0, r.stderr?.slice(-800) || JSON.stringify(r.data?.error))
  return r
}
function cli(...args) {
  const r = ok(lab.kkwari(...args))
  assert.equal(r.data.ok, true)
  return r
}
function kb(dir) {
  return Number.parseInt(ok(lab.run('du', ['-sk', dir])).stdout, 10)
}
function build(ids = []) {
  const run = ok(
    lab.run(process.execPath, [
      '--input-type=module',
      '-e',
      `
    import { modules } from './scripts/client/wasm.mjs'
    modules.push(...${JSON.stringify(ids)})
    await import('./scripts/client/build.mjs')
  `,
    ]),
  )
  const v = JSON.parse(run.stdout)
  assert.equal(v.modules.length, ids.length + 4)
  return {
    ms: run.ms,
    cargoMs: v.cargoMs,
    compiled: v.compiled,
    rebuilt: v.modules.filter((x) => x.rebuilt).map((x) => x.id),
    wasmKiB: kb('target/kkwari-browser'),
    siteKiB: kb('dist/client/site'),
    gzip: v.modules.reduce((s, x) => s + x.compressed, 0),
  }
}
function observe() {
  const run = ok(
    lab.run(process.execPath, [
      '--input-type=module',
      '-e',
      `
    import {browserTest} from './tests/client/support.mjs'
    const report=await browserTest('chromium',async({create,logs})=>{
      const requests={}
      for(const [actor,key] of [['seoyun','shop'],['daon','room']]){
        const start=logs().length
        await create(actor,key)
        requests[key]=logs().slice(start).filter(x=>x.path.endsWith('.wasm')).map(x=>x.path.split('/').at(-1).split('-')[0]).sort()
      }
      return {requests}
    })
    console.log(JSON.stringify(report))
  `,
    ]),
  )
  const v = JSON.parse(run.stdout)
  assert.deepEqual(v.requests, { shop: ['market'], room: ['market', 'pulse', 'social'] })
  return { version: v.version, requests: v.requests }
}
try {
  let expectedContext, baseCases, expectedExample
  for (const count of [0, 30, 90]) {
    while (extra.length < count) {
      const id = 'stock' + (extra.length + 1)
      cli('new', id, '--api')
      extra.push(id)
    }
    const context = cli('context', 'market', '--case', 'order').data
    const digest = createHash('sha256').update(JSON.stringify(context)).digest('hex')
    expectedContext ??= digest
    assert.equal(digest, expectedContext)
    const client = build()
    const f = count ? fingerprint(lab.dir) : baseline(lab.dir)
    report.product ??= f
    assert.deepEqual(f, report.product)
    if (count) assert.equal(client.compiled, 0)
    const focused = cli('check', 'market')
    assert.equal(focused.data.cases, 10)
    if (count) assert.equal(focused.data.rebuilt, false)
    const full = cli('check')
    baseCases ??= full.data.cases
    assert.equal(full.data.cases, baseCases + count * 2)
    assert.equal(full.data.runs, full.data.cases * 3)
    // Authoring touches the two named contracts. Even an unrelated feature
    // added in a different directory must not change this example.
    const describe = () => ok(author('./kkwari', ['ui', '--compose', 'shop.totalKrw', 'live.revenueKrw']))
    const initial = describe()
    const proposal = JSON.parse(initial.stdout)
    assert.deepEqual(proposal.exports, ['shop_totalKrw', 'live_revenueKrw'])
    expectedExample ??= proposal.example
    assert.equal(proposal.example, expectedExample)
    const trace = [initial.trace]
    const uiMs = Array.from({ length: 3 }, () => {
      const sample = describe()
      trace.push(sample.trace)
      assert.equal(JSON.parse(sample.stdout).example, expectedExample)
      return sample.ms
    })
    const step = {
      features: original + count,
      synthetic: count,
      context: digest,
      sourceBytes: context.sourceBytes,
      site: f.site,
      client,
      focusedMs: focused.ms,
      focusedCases: focused.data.cases,
      focusedRuns: focused.data.runs,
      focusedRebuilt: focused.data.rebuilt,
      fullMs: full.ms,
      fullBuildMs: full.data.buildMs,
      cases: full.data.cases,
      runs: full.data.runs,
      author: {
        screen: proposal.screen,
        exports: proposal.exports,
        code: proposal.example,
        trace,
        first: initial.ms,
        uiMs,
        bytes: Buffer.byteLength(proposal.example),
        example: createHash('sha256').update(proposal.example).digest('hex'),
      },
      nativeKiB: kb('target/kkwari-dev'),
    }
    report.source.push(step)
    console.error(
      'features',
      step.features,
      'compiled',
      client.compiled,
      'focused',
      step.focusedMs,
      'full',
      step.fullMs,
      step.cases,
      'cases',
      step.nativeKiB,
      'KiB',
    )
  }
  const file = 'engine/features/market/mod.rs'
  const before = lab.read(file)
  const edit = before.replace(
    'self.products.iter().map(|p| p.quantity).sum()',
    'self.products.iter().fold(0, |n,p| n + p.quantity)',
  )
  assert.notEqual(edit, before)
  let shipped = 0
  for (const count of [0, 8, 28]) {
    const selected = extra.slice(0, count)
    const added = selected.slice(shipped)
    // The public scaffold normally needs no grant. Use a review-only copy
    // for the application's grant-checked browser registry. No new Go route.
    for (const id of added) {
      const path = 'engine/features/' + id + '/contract.json'
      const v = JSON.parse(lab.read(path))
      v.view.grants = ['reader']
      for (const c of v.view.columns) c.grant = 'reader'
      Object.assign(v.commands[0], { grant: 'reader', scopes: ['review'] })
      lab.write(path, JSON.stringify(v))
    }
    const prefix = build(selected)
    assert.deepEqual(prefix.rebuilt, added)
    const expected = fingerprint(lab.dir)
    const warm = build(selected)
    assert.equal(warm.compiled, 0)
    const renderer = observe()
    lab.write(file, edit)
    const modified = build(selected)
    assert.deepEqual(modified.rebuilt, ['market'])
    lab.write(file, before)
    const restored = build(selected)
    assert.deepEqual(restored.rebuilt, ['market'])
    assert.deepEqual(fingerprint(lab.dir), expected)
    const step = {
      count: 4 + count,
      prefix,
      warm,
      renderer,
      modified,
      restored,
      site: expected.site,
      workerGzip: statSync(join(lab.dir, 'dist/client/site/assets/worker.js.gz')).size,
    }
    report.packages.push(step)
    console.error(
      'packaged',
      step.count,
      'added',
      added.length,
      'edit',
      modified.ms,
      'warm',
      warm.ms,
      'ms',
      'worker',
      step.workerGzip,
    )
    shipped = count
  }
  console.log(JSON.stringify(finish(report), null, 2))
} finally {
  lab.close()
}
