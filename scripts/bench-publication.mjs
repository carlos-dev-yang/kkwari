import assert from 'node:assert/strict'
import { brotliCompressSync, gzipSync } from 'node:zlib'
import { startCatalogue } from '../server/catalogue.mjs'
import { compilePlan } from '../publication/plan.mjs'
import { reader } from '../publication/source.mjs'
import { site } from '../publication/site.mjs'
import { listen } from '../publication/http.mjs'
import { decodeInput } from '../publication/input.mjs'
import { disposable } from './disposable.mjs'
import { measurePages } from './bench-pages.mjs'
import { distribution, machine, ms, round } from './stats.mjs'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const trials = Number(process.env.KKWARI_PUBLIC_SAMPLES ?? 50)
const edits = Number(process.env.KKWARI_DOC_EDITS ?? 10)
assert.ok(Number.isSafeInteger(trials) && trials >= 5 && trials <= 100)
assert.ok(Number.isSafeInteger(edits) && edits >= 1 && edits <= 50)
const report = {
  machine: machine(),
  date: new Date(),
  unit: 'ms',
  trials,
  edits,
  method:
    'Local HTTP response fully consumed. Sequential requests after five warmups, no internet, CDN or browser time. Full CLI wall clock in a new working copy for edits. No model or token cost simulated.',
  runtime: {},
  author: {},
  size: {},
}

async function measureRuntime() {
  const plan = compilePlan()
  const svc = await startCatalogue({ scope: 'public' })
  const native = reader(plan, svc.connection),
    wasm = reader(plan, svc.connection, 'wasm')
  const fixedOrigin = 'https://relay.example'
  try {
    let revision
    for (const [target, source] of [
      ['native', native],
      ['wasm', wasm],
    ])
      for (const mode of ['static', 'hybrid', 'request']) {
        const keyName = target === 'native' ? mode : 'wasm-' + mode
        const before = ms()
        const snapshot = await site(plan, source, { origin: fixedOrigin, mode })
        const app = await listen(() => snapshot, { decodeInput })
        report.runtime[keyName] = { startup: round(ms() - before) }
        try {
          const get = async (path, options) => {
            const start = ms()
            const response = await fetch(app.url + path, options)
            const bytes = await response.text()
            const elapsed = round(ms() - start)
            assert.equal(response.status, 200)
            if (path === '/current') {
              assert.equal(JSON.parse(bytes).rows[0].totalKrw, 19060)
            } else {
              assert.ok(bytes.includes('28,060원') || bytes.includes('"totalKrw":28060'))
              revision ??= response.headers.get('relay-revision')
              assert.equal(response.headers.get('relay-revision'), revision)
            }
            return elapsed
          }
          const series = async (key, path, options) => {
            for (let i = 0; i < 5; i++) await get(path, options)
            svc.calls.length = 0
            const samples = []
            for (let i = 0; i < trials; i++) samples.push(await get(path, options))
            const effects = path === '/current' ? 1 : mode === 'request' ? 2 : 0
            assert.equal(svc.calls.length, Math.min(trials * effects, 128))
            report.runtime[keyName][key] = { ...distribution(samples), effectsPerRequest: effects }
          }
          await series('html', '/print/')
          await series('json', '/print/document.json')
          if (mode === 'hybrid')
            await series('current', '/current', {
              method: 'POST',
              headers: { 'content-type': 'application/json', accept: 'application/json' },
              body: '{"copies":101,"inks":2}',
            })
          if (mode !== 'request' && target === 'native') {
            const sizes = {}
            for (const [key, bytes] of snapshot.files) {
              const k = key.startsWith('/assets/') ? key.split('/').at(-1) : key
              if (!key.startsWith('/assets/') && !key.startsWith('/print/')) continue
              sizes[k] = {
                bytes: bytes.length,
                gzip: gzipSync(bytes).length,
                brotli: brotliCompressSync(bytes).length,
              }
            }
            report.size[mode] = sizes
          }
        } finally {
          await app.close()
        }
      }
    report.runtime.drafts = svc.drafts()
    assert.equal(report.runtime.drafts, 0)
  } finally {
    native.close()
    wasm.close()
    await svc.close()
  }
}

function measureAuthor() {
  const copy = disposable()
  const { read, write, run, dir } = copy
  const check = (...args) => {
    const result = run('./kkwari', ['docs', ...args])
    const parsed = JSON.parse(result.stdout)
    assert.equal(result.status, 0, JSON.stringify(parsed))
    return { ms: result.ms, ...parsed }
  }
  try {
    const initial = check('check', 'print', '--brief')
    assert.ok(initial.rebuilt)
    assert.equal(initial.reads, 2)
    report.author.cold = initial
    // Measure the bytes an agent receives, including the trailing newline.
    // The timing wrapper is diagnostic data and must stay outside that count.
    const ctx = run('./kkwari', ['docs', 'context', 'print'])
    assert.equal(ctx.status, 0)
    assert.equal(JSON.parse(ctx.stdout).ok, true)
    report.author.contextBytes = Buffer.byteLength(ctx.stdout)
    const file = 'publication/pages/print.json'
    const original = read(file)
    function series(key, op) {
      const samples = []
      for (let i = 0; i < edits; i++) samples.push(op(i))
      report.author[key] = { ...distribution(samples), samples }
    }
    series('changeCopy', (i) => {
      const data = JSON.parse(original)
      data.summary += ' 안내 ' + (i + 1)
      write(file, JSON.stringify(data))
      const result = check('check', 'print', '--brief')
      assert.equal(result.rebuilt, false)
      assert.equal(result.reads, 2)
      return result.ms
    })
    write(file, original)
    const rule = 'publication/reads/estimates.json',
      raw = read(rule)
    series('invalidField', (i) => {
      const data = JSON.parse(raw)
      data.fields.push(i % 2 ? 'vendorId' : 'futurePrivate')
      write(rule, JSON.stringify(data))
      const result = run('./kkwari', ['docs', 'check', 'print', '--brief'])
      assert.equal(result.status, 1)
      const failure = JSON.parse(result.stdout)
      assert.equal(failure.error.path, '$.reads.estimates.fields[8]')
      assert.equal(failure.error.code, 'PRIVATE_FIELD')
      return result.ms
    })
    write(rule, raw)
    report.growth = measurePages(copy, ctx.stdout)
    const start = ms()
    const extra = {
      version: 1,
      path: '/paper/',
      lang: 'ko',
      title: '용지 안내',
      summary: '인쇄용 종이를 고르는 방법입니다.',
      paragraphs: [],
      links: ['home'],
      translations: [],
    }
    const home = JSON.parse(read('publication/pages/home.json'))
    home.links.push('paper')
    write('publication/pages/paper.json', JSON.stringify(extra))
    write('publication/pages/home.json', JSON.stringify(home))
    const next = check('check', 'paper', '--brief')
    assert.equal(next.rebuilt, false)
    assert.equal(next.reads, 0)
    assert.equal(next.pages, 1)
    const addedMs = round(ms() - start)
    const all = check('check', '--brief')
    assert.equal(all.pages, 6)
    assert.equal(all.reads, 3)
    assert.equal(all.rebuilt, false)
    assert.equal(existsSync(join(dir, 'dist')), false)
    assert.equal(existsSync(join(dir, 'target', 'wasm32-unknown-unknown')), false)
    report.author.addPage = {
      files: ['publication/pages/paper.json', 'publication/pages/home.json'],
      sourceBytes: Buffer.byteLength(JSON.stringify(extra)),
      writeAndCheckMs: addedMs,
      all,
    }
    // A rule-only change does not update the wire contract. Two explicit
    // Wasm reads must see that edit even without any existing dist directory.
    const runWasm = () => check('read', 'print', '--target', 'wasm')
    const first = runWasm()
    const rust = 'engine/features/press/mod.rs'
    const initialRule = read(rust)
    assert.deepEqual(
      first.rows.map((r) => r.totalKrw),
      [19060, 28060],
    )
    write(
      rust,
      initialRule.replace(
        'total_krw: print.total_krw + ink_krw,',
        'total_krw: print.total_krw + ink_krw + 7,',
      ),
    )
    const second = runWasm()
    const native = check('read', 'print')
    assert.equal(second.revision, native.revision)
    assert.deepEqual(
      second.rows.map((r) => r.totalKrw),
      [19067, 28067],
    )
    assert.equal(existsSync(join(dir, 'dist')), false)
    report.author.explicitWasm = {
      firstMs: first.ms,
      afterRuleChangeMs: second.ms,
      initial: first.rows.map((r) => r.totalKrw),
      changed: second.rows.map((r) => r.totalKrw),
      nativeMatches: true,
    }
  } finally {
    copy.close()
  }
}
await measureRuntime()
measureAuthor()
report.ok = true
console.log(JSON.stringify(report, null, 2))
