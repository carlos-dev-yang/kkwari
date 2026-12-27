// Paired comparison on the same source. The control switches KKWARI_ONLY
// inside one Cargo unit as before. Both run all assertions on every pass.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, copyFileSync, mkdirSync, readFileSync, chmodSync } from 'node:fs'
import { root } from '../node/paths.mjs'
import { promisify } from 'node:util'
import { disposable } from './disposable.mjs'
import { machine, distribution } from './stats.mjs'
const count = Number(process.env.KKWARI_BUILD_SAMPLES ?? 5)
assert.ok(Number.isInteger(count) && count >= 1 && count <= 30)
const sequence = ['edition', 'supply', 'press', 'vote', 'all']
const output = {
  ok: false,
  date: new Date(),
  machine: machine(),
  unit: 'ms',
  sequence,
  count,
  method:
    'Two new directories, same modules and registry cache, wall clock including Cargo, validator and tests. First sweep reported separately.',
}

function measure(control) {
  const copy = disposable()
  const { kkwari, read, write, run } = copy
  if (control) write('scripts/unit.mjs', "export const devUnit = () => ({args:[],bin:'kkwari-native'})\n")
  const stats = () => Number.parseInt(run('du', ['-sk', 'target/kkwari-dev']).stdout, 10)
  const test = (id) => {
    const r = kkwari('check', ...(id === 'all' ? [] : [id]))
    assert.equal(r.status, 0, JSON.stringify(r.data.error ?? r.data.reports?.at(-1)))
    assert.equal(r.data.runs, r.data.cases * 3)
    if (id !== 'all') assert.deepEqual(r.data.modules, [id])
    return { id, ms: r.ms, cargoMs: r.data.buildMs, rebuilt: r.data.rebuilt, runs: r.data.runs }
  }
  try {
    const first = sequence.map(test)
    const samples = []
    for (let i = 0; i < count; i++) {
      const row = sequence.map(test)
      if (!control)
        assert.equal(row.filter((e) => e.rebuilt).length, 0, 'Unexpected recompilation on a warm switch')
      samples.push(...row)
    }
    const summary = {
      first,
      samples,
      diskKiB: stats(),
      reused: samples.filter((x) => !x.rebuilt).length,
      wall: distribution(samples.map((x) => x.ms)),
      cargo: distribution(samples.map((x) => x.cargoMs)),
    }
    const editTimes = []
    const source = 'engine/features/press/mod.rs'
    const text = read(source)
    for (let i = 0; i < count; i++) {
      write(source, text.replace('.after(150)', '.after(' + (150 + i) + ' - ' + i + ')'))
      const r = test('press')
      assert.equal(r.rebuilt, true)
      editTimes.push(r.ms)
    }
    summary.focusedEdit = distribution(editTimes)
    summary.focusedEditSamples = editTimes
    write(source, text)
    test('press')
    return summary
  } finally {
    copy.close()
  }
}
async function invalidation() {
  const copy = disposable()
  const { kkwari, read, write } = copy
  const call = async (id) => {
    const result = await promisify(execFile)('./kkwari', ['check', id, '--json'], {
      cwd: copy.dir,
      maxBuffer: 2 ** 23,
    })
    const item = JSON.parse(result.stdout)
    assert.deepEqual(item.modules, [id])
    return item.rebuilt
  }
  try {
    const ids = ['press', 'edition', 'vote']
    await Promise.all(ids.map(call))
    const repeated = await Promise.all(ids.map(call))
    assert.deepEqual(repeated, [false, false, false])
    const rule = 'engine/features/edition/rules.rs'
    const saved = read(rule)
    write(rule, saved.replace('80 * sheets', '81 * sheets'))
    const errors = {}
    for (const id of ['press', 'edition']) {
      const result = kkwari('check', id)
      assert.equal(result.status, 1)
      assert.equal(result.data.rebuilt, true)
      const diff = result.data.reports.find((x) => !x.ok).diff
      assert.match(diff.path, /Krw$/)
      errors[id] = diff
    }
    assert.equal(await call('vote'), false)
    write(rule, saved)
    assert.deepEqual(await Promise.all(ids.map(call)), [true, true, false])
    const file = 'engine/features/press/cases/read.json'
    write(file, read(file).replace('19060', '19061'))
    const broken = kkwari('check', 'press')
    assert.equal(broken.status, 1)
    assert.equal(broken.data.rebuilt, false)
    const diagnostic = broken.data.reports.find((r) => !r.ok).diff
    assert.equal(diagnostic.path, '$.expect.estimate.totalKrw')
    return { parallel: ids, errors, unrelatedRebuilt: false, caseOnly: diagnostic }
  } finally {
    copy.close()
  }
}

function editRenderers() {
  const copy = disposable()
  const { dir, run, read, write } = copy
  try {
    mkdirSync(dir + '/dist/studio', { recursive: true })
    copyFileSync(root + 'dist/studio/press.wasm', dir + '/dist/studio/press.wasm')
    // Put sentinels first on PATH. A UI-only rebuild must not invoke Rust
    // even indirectly or require a preexisting target tree.
    for (const name of ['rustc', 'cargo']) {
      write(name, '#!/bin/sh\ntouch rust-invoked\nexit 1\n')
      chmodSync(dir + '/' + name, 0o755)
    }
    const build = () => {
      const child = run(process.execPath, ['scripts/studio.mjs'], {
        env: { ...process.env, PATH: dir + ':' + process.env.PATH },
      })
      assert.equal(child.status, 0, child.stderr)
      assert.equal(existsSync(dir + '/target') || existsSync(dir + '/rust-invoked'), false)
      assert.deepEqual(
        readFileSync(dir + '/dist/site/studio-ui/engine.wasm'),
        readFileSync(root + 'dist/studio/press.wasm'),
      )
      return child.ms
    }
    const result = { initial: build(), rustInvocations: 0 }
    const bundle = (id) => read('dist/site/studio-ui/' + id + '.mjs')
    for (const [file, id, other] of [
      ['ReactQuote.jsx', 'react', 'vue'],
      ['VueQuote.vue', 'vue', 'react'],
    ]) {
      const path = 'studio/' + file
      const normal = read(path),
        otherUI = bundle(other),
        worker = bundle('worker')
      const times = []
      for (let i = 0; i < count; i++) {
        const previous = bundle(id)
        write(path, normal.replace('인쇄 조건', '인쇄 조건 ' + i))
        times.push(build())
        assert.notEqual(bundle(id), previous)
        assert.equal(bundle(other), otherUI)
        assert.equal(bundle('worker'), worker)
      }
      result[id] = { times, wall: distribution(times) }
    }
    return result
  } finally {
    copy.close()
  }
}
output.ui = editRenderers()
output.shared = measure(true)
console.error('One Cargo unit', output.shared.wall)
output.isolated = measure(false)
console.error('Separate Cargo units', output.isolated.wall)
assert.deepEqual(
  output.shared.samples.map((x) => x.runs),
  output.isolated.samples.map((x) => x.runs),
)
output.change = await invalidation()
output.ok = true
console.log(JSON.stringify(output, null, 2))
