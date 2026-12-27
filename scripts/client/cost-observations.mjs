// Offline verification. Compare each run with the checked-out source and the
// other producers, never with tools installed on the reviewer's computer.
import assert from 'node:assert/strict'
import { distribution } from '../stats.mjs'
import { source } from './source.mjs'
import { changes, compilation, growth, positive, shipped } from './cost-cases.mjs'
export { changes, growth }

const commands = {
  build: 'node scripts/client/bench.mjs',
  'build-incremental': 'node scripts/client/bench.mjs --incremental',
  growth: 'node scripts/client/growth.mjs',
  'check-cost': 'node scripts/client/check-cost.mjs',
  change: 'node scripts/client/change-cost.mjs',
  startup: 'node tests/client/startup.mjs',
}

export function checkOrigin(kind, run, stamp, reference) {
  assert.equal(run?.ok, true, 'missing successful record')
  const origin = run.provenance
  assert.ok(origin && typeof origin === 'object', 'missing provenance (old measurement format)')
  assert.equal(origin.format, 'relay.cost/1', 'provenance.format')
  assert.equal(origin.kind, kind, 'provenance.kind')
  assert.equal(origin.source, stamp, 'provenance.source does not match this checkout')
  assert.ok(typeof run.created === 'string' && Number.isFinite(Date.parse(run.created)), 'created')
  const host = run.machine
  for (const key of ['platform','arch','cpu','node','zlib','rustc','cargo','go','npm','esbuild','typescript','playwright']) {
    assert.ok(typeof host?.[key] === 'string' && host[key].trim(), 'machine.' + key)
    if (reference) assert.equal(host[key], reference[key], 'machine.' + key + ' differs from build.json')
  }
  positive(host.cores, 'machine.cores')
  if (reference) assert.equal(host.cores, reference.cores, 'machine.cores')
  const cli = kind === 'check-cost'
  const web = kind === 'build' || kind === 'build-incremental'
  assert.deepEqual(origin.conditions, {
    target: 'empty',
    goCache: web ? 'private' : cli ? 'unused' : 'shared',
    devIncremental: cli ? 'both' : kind === 'build-incremental' ? 'true' : 'default',
    gzipLevel: cli ? null : 6,
    offline: true,
  })
}

function builds(run, compact, product) {
  assert.deepEqual(run.product, product)
  assert.equal(run.compact, compact)
  assert.equal(run.edits, 12)
  const ids = ['units', 'subtotal', 'shortage', 'purchasable', 'can-add']
  assert.deepEqual(run.rows.map(r => r.kind), [
    'empty-project', ...Array.from({length: 5}, (_, i) => 'warm-' + (i+1)), 'unrelated-new-feature',
    ...ids.map(k => 'equivalent-' + k), ...Array.from({length: 12}, (_, i) => 'wrong-total-by-' + (i+1)),
    'restored', 'after-rejected-build',
  ])
  const cold = run.rows[0]
  const errors = []
  for (const { kind, web, native, proof } of run.rows) {
    const initial = kind === 'empty-project'
    const reuse = kind.startsWith('warm-') || kind === 'unrelated-new-feature'
    compilation(web, initial ? shipped : reuse ? [] : ['market'], initial ? undefined : reuse ? 0 : 1)
    assert.equal(native.rebuilt, !reuse, kind + ' native.rebuilt')
    assert.equal(native.runs, native.cases * 3)
    assert.deepEqual({ ...web.hashes, market: cold.web.hashes.market }, cold.web.hashes, kind + ' unaffected modules')
    if (kind.startsWith('wrong-total-')) {
      assert.ok(native.cases > 0 && native.cases <= 8)
      const diff = native.issue.why
      assert.equal(diff.path, '$.expect.storefront.totalKrw')
      assert.equal(diff.expected, 56000)
      assert.equal(diff.actual - diff.expected, Number(kind.split('-').at(-1)))
      assert.notEqual(web.hashes.market, cold.web.hashes.market)
      errors.push(web.hashes.market)
    } else assert.equal(native.cases, 10)
    if (kind.startsWith('equivalent-')) assert.ok(proof.ok && proof.order === 56000)
    if (reuse || kind === 'restored' || kind === 'after-rejected-build')
      assert.deepEqual(web.hashes, cold.web.hashes)
    positive(web.wallMs, kind + ' web time')
    positive(native.wallMs, kind + ' native time')
  }
  assert.equal(new Set(errors).size, run.edits, 'each wrong total must produce a distinct module')
  assert.deepEqual(Object.keys(cold.web.hashes).sort(), [...shipped].sort())
  for (const [id, hash] of Object.entries(cold.web.hashes))
    assert.ok(product.modules['engine/' + id + '-' + hash + '.wasm'].startsWith(hash))
  assert.ok(run.badBuild.status > 0 && run.badBuild.keptPrevious === true)
  const median = (prefix, type) =>
    distribution(run.rows.filter(r => r.kind.startsWith(prefix)).map(r => r[type].wallMs)).p50
  return {
    coldWeb: cold.web.wallMs, coldNative: cold.native.wallMs, compiled: cold.web.compiled,
    warmWeb: median('warm-', 'web'), warmNative: median('warm-', 'native'),
    editWeb: median('equivalent-', 'web'), editNative: median('equivalent-', 'native'),
    wrong: median('wrong-total-', 'native'),
    growthKiB: run.repeatedGrowthKiB, coldKiB: cold.diskKiB, lastKiB: run.rows.at(-1).diskKiB,
  }
}

function checks(all) {
  const result = {}
  for (const mode of ['compact', 'incremental']) {
    assert.deepEqual(all[mode].map(v => v.features), [10, 100])
    result[mode] = all[mode].map(trial => {
      assert.equal(trial.incremental, mode === 'incremental')
      const rows = [trial.initial, trial.warm, ...trial.changes]
      assert.deepEqual(rows.map(v => v.label), ['initial', 'unchanged', 'units', 'subtotal', 'shortage'])
      for (const r of rows) {
        assert.equal(r.rebuilt, r.label !== 'unchanged')
        assert.equal(r.cases, trial.features === 10 ? 87 : 267)
        assert.equal(r.runs, r.cases * 3)
        positive(r.buildMs, 'native build time')
        positive(r.validationMs, 'native validation time')
        assert.ok(r.totalMs >= r.buildMs && r.totalMs >= r.validationMs && r.diskKiB > 0)
      }
      const build = distribution(trial.changes.map(r => r.buildMs))
      const total = distribution(trial.changes.map(r => r.totalMs))
      assert.deepEqual(trial.build, build)
      assert.deepEqual(trial.total, total)
      return { features: trial.features, buildMs: build.p50, totalMs: total.p50 }
    })
  }
  return result
}

function routes(startup, product, machine, chromium) {
  // Startup is collected by the separate browser suite. Check its shared
  // environment fields and the real packaged bytes, including gzip.
  assert.deepEqual(startup.product, product)
  for (const key of ['node', 'platform', 'arch', 'rustc', 'cpu', 'cores'])
    assert.equal(startup.machine?.[key], machine[key], 'machine.' + key)
  assert.equal(startup.trials, 10)
  assert.deepEqual(startup.results.map(r => r.name + '/' + r.key).sort(), [
    'chromium/room', 'chromium/shared', 'chromium/shop', 'webkit/room', 'webkit/shared', 'webkit/shop',
  ])
  return startup.results.map(({ name, version, key, cold, live, warm }) => {
    if (name === 'chromium') assert.equal(version, chromium, 'Chromium version differs from growth.json')
    for (const t of [cold, live, warm]) assert.equal(t.readings.length, 10)
    assert.equal(live.wasmBodyBytes.max, 0)
    return {
      name, key,
      body: cold.wasmBodyBytes.p50,
      init: cold.initMs.p50,
      ready: cold.raf.p50,
      secondTab: live.raf.p50,
      warm: warm.raf.p50,
    }
  })
}

export function costs(report, product) {
  const stamp = source()
  let machine
  function read(kind, inspect) {
    try {
      const run = report(kind)
      if (kind !== 'startup') checkOrigin(kind, run, stamp, machine)
      machine ??= run.machine
      return inspect(run)
    } catch (cause) {
      const detail = cause instanceof TypeError ? 'missing or malformed observation' : cause.message
      throw Object.assign(new Error('Invalid ' + kind + '.json — ' + detail + '\nRun ' + commands[kind]), {
        code: 'COST_EVIDENCE', dataset: kind,
      })
    }
  }
  const build = read('build', run => builds(run, true, product))
  const compiled = build.compiled
  const incremental = read('build-incremental', run => {
    const other = builds(run, false, product)
    assert.equal(other.compiled, compiled, 'cold browser compilation count')
    return other
  })
  const scale = read('growth', run => {
    const result = growth(run, product)
    assert.equal(result.source[0].compiled, compiled, 'cold browser compilation count')
    return result
  })
  const change = read('change', run => {
    const result = changes(run, product)
    assert.equal(run.checks[0].compiled, compiled, 'cold browser compilation count')
    return result
  })
  return {
    build, incremental, routes: read('startup', run => routes(run, product, machine, scale.packages[0].chromium)),
    changes: change, growth: scale, checks: read('check-cost', checks), machine,
  }
}
