// Black-box matrix in author-isolation.ko.md. Start broken and cold so that
// no earlier catalogue can stand in for the contracts under examination.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { disposable } from '../../scripts/disposable.mjs'

const single = './kkwari ui shop totalKrw'
const combined = './kkwari ui --compose shop.totalKrw live.revenueKrw'
const types = 'node scripts/client/types.mjs'
const booking = './kkwari check booking --brief'
const lab = disposable()
const file = join(lab.dir, 'client/contracts.mts')
const original = readFileSync(file)
const intact = () => existsSync(file) && readFileSync(file).equals(original)
const checks = []

// Continue after a mismatch, including the negative control for that row.
// The release runner consumes JSON on stdout and shows stderr on failure.
function probe(condition, command, success, inspect) {
  const [bin, ...args] = command.split(' ')
  const run = lab.run(bin === 'node' ? process.execPath : bin, args)
  const result = { condition, command, status: run.status, ms: run.ms }
  checks.push(result)
  let data
  try {
    if (bin === './kkwari') {
      data = JSON.parse(run.stdout)
      if (data.error) result.code = data.error.code
      assert.equal(data.ok, success)
    } else if (run.status) {
      result.code = run.stderr.match(/INVALID_GRANT|INVALID_JSON|COMPILE_ERROR|STALE_TYPES|Stale/)?.[0]
    }
    assert.equal(run.status, success ? 0 : 1)
    inspect(data, run.stderr + run.stdout)
  } catch (error) {
    const message = run.stderr.split('\n').find((line) => line.includes('UNRELATED_BOOKING'))
    result.failure = {
      expected: success ? 'success' : 'rejection',
      observed: data?.error ?? message?.trim() ?? result.code ?? (run.stderr || run.stdout).slice(0, 240),
      detail: error.message.slice(0, 240),
    }
    console.error(condition, command, JSON.stringify(result.failure))
  }
  return result
}

function ui(condition, command, allowed) {
  probe(condition, command, allowed, (data) => {
    if (!allowed) {
      assert.ok(['INVALID_GRANT', 'STALE_TYPES'].includes(data.error.code))
      assert.equal(data.example, undefined)
      return
    }
    assert.equal(data.example.match(/\bstartKkwari\(/g)?.length, 1)
    assert.match(data.example, /shop\.totalKrw\.getSnapshot\(\)/)
    assert.match(data.example, /shop\.totalKrw\.watch\(/)
    if (command === single) {
      assert.deepEqual([data.slot, data.module, data.kind], ['shop', 'market', 'reader'])
      assert.equal(data.fields.length, 1)
      const [field] = data.fields
      assert.deepEqual([field.name, field.type.type, field.grant, field.unit, field.optional],
        ['totalKrw', 'integer', 'customer', 'KRW', false])
      assert.match(data.example, /startKkwari\('shop'/)
    } else {
      assert.equal(data.screen, 'room')
      assert.deepEqual(data.exports, ['shop_totalKrw', 'live_revenueKrw'])
      assert.match(data.example, /startKkwari\('room'/)
      assert.match(data.example, /live\.revenueKrw\.getSnapshot\(\)/)
      assert.match(data.example, /live\.revenueKrw\.watch\(/)
    }
  })
}

function declarations(condition, valid) {
  for (const flag of ['--write', '--rust']) {
    // Generation must work from scratch. A rejected write must preserve the
    // checked-in file, even if the generator fails after processing a slot.
    const fresh = valid && flag === '--write'
    if (fresh) rmSync(file)
    const result = probe(condition, types + ' ' + flag, valid, (_, output) => {
      assert.ok(intact(), 'client/contracts.mts is missing or changed')
      if (!valid) assert.match(output, /INVALID_GRANT/)
    })
    const matches = intact()
    result[fresh ? 'regenerated' : 'preserved'] = matches
    // Keep the next check independent even after a failed write.
    if (!matches) writeFileSync(file, original)
  }
}

function exercise(condition, broken, bookingError) {
  ui(condition, combined, broken !== 'market' && broken !== 'pulse')
  ui(condition, single, broken !== 'market')
  declarations(condition, !broken || broken === 'booking')
  if (broken && broken !== 'booking') return
  probe(condition, booking, !broken, (data) => {
    if (!broken) {
      assert.ok(data.cases > 0 && data.runs > 0)
      return
    }
    assert.equal(data.runs, 0)
    if (bookingError === 'UNRELATED_BOOKING') {
      assert.match(data.error.detail, /UNRELATED_BOOKING/)
    } else {
      assert.equal(data.error.code, bookingError)
      assert.match(data.error.file, /features\/booking\/contract\.json$/)
    }
  })
}

function corrupt(id, name, edit, expected) {
  const path = 'engine/features/' + id + '/' + name
  const source = lab.read(path)
  try {
    lab.write(path, edit(source))
    exercise(id + '/' + name + ' ' + expected, id, expected)
  } finally {
    lab.write(path, source)
  }
}

try {
  for (const dir of ['target', 'dist']) assert.equal(existsSync(join(lab.dir, dir)), false)
  const { screens } = await import(pathToFileURL(file).href)
  assert.deepEqual(Object.fromEntries(Object.entries(screens).map(([slot, value]) => [slot, value.module])), {
    shop: 'market', live: 'pulse', feed: 'social', vote: 'gallery', shared: 'gallery', host: 'gallery', wall: 'gallery',
  })
  corrupt('booking', 'mod.rs', (s) => s + '\ncompile_error!("UNRELATED_BOOKING");\n', 'UNRELATED_BOOKING')
  corrupt('booking', 'contract.json', () => '{"version":', 'INVALID_JSON')
  for (const id of ['booking', 'social', 'gallery', 'pulse', 'market']) {
    corrupt(id, 'contract.json', (source) => {
      const spec = JSON.parse(source)
      assert.ok(!spec.view.grants.includes('undeclared'))
      spec.view.columns[0].grant = 'undeclared'
      return JSON.stringify(spec)
    }, 'INVALID_GRANT')
  }
  exercise('restored')
  // A verifier must not obtain a green result by overwriting the user's
  // declarations. Exercise both integrity checks with the same bad input.
  const stale = original.toString().replace(/\btotalKrw(\s*:\s*)number\b/, 'totalKrw$1string')
  assert.notEqual(stale, original.toString())
  for (const flag of ['--check', '--rust']) {
    writeFileSync(file, stale)
    probe('edited type', types + ' ' + flag, false, (_, output) => {
      assert.match(output, /stale/i)
      assert.ok(readFileSync(file, 'utf8') === stale, 'a verifier rewrote the bad type')
    })
  }
} finally {
  lab.close()
}

const failures = checks.filter((entry) => entry.failure).length
console.log(JSON.stringify({ ok: !failures, failures, checks }))
if (failures) process.exitCode = 1
