// Rehearse a policy change in a disposable source tree. Works in the source
// ZIP without Git, installed npm packages, the full app or a browser.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const cli = 'kkwari'
const cwd = mkdtempSync(join(tmpdir(), 'kkwari-booklet-'))
const feature = join(cwd, 'engine/features/booklet')

function check(...args) {
  const { error, status, stdout, stderr } = spawnSync(process.execPath, [cli, 'check', 'booklet', ...args, '--json'], {
    cwd, encoding: 'utf8',
  })
  if (error) throw error
  if (!stdout) throw Error(stderr || 'No output for ' + args.join(' '))
  const data = JSON.parse(stdout)
  assert.equal(status, data.ok ? 0 : 1, stderr || stdout)
  return data
}

function verify(expectedSheets) {
  const report = check()
  assert.equal(report.ok, true, JSON.stringify(report.error ?? report.reports?.find(row => !row.ok)))
  assert.deepEqual([report.cases, report.runs, report.effects, report.viewChecks], [2, 6, 0, 1])
  const layout = name => report.reports.find(row => row.file === 'booklet/' + name)?.final.layout
  assert.deepEqual(layout('plan'), { sheets: 4, blanks: 2 })
  assert.deepEqual(layout('reject'), { sheets: expectedSheets, blanks: 0 })
}

try {
  // Skip any booklet the reader may already have installed or edited.
  for (const path of [
    cli, 'Cargo.toml', 'Cargo.lock', 'package.json', 'engine', 'publication/compiler',
    'node', 'runtime', 'adapters', 'backend', 'scripts', 'scenarios', 'tests',
  ]) cpSync(join(root, path), join(cwd, path), {
    recursive: true, filter: source => source !== join(root, 'engine/features/booklet'),
  })
  cpSync(new URL('./booklet/', import.meta.url), feature, { recursive: true })
  verify(12)
  console.log('PASS  14 pages · 4 sheets · 2 blank pages · 49 pages refused')

  // The new binder accepts 40 pages. State the acceptance boundary first.
  const test = join(feature, 'cases/reject.json')
  const trial = JSON.parse(readFileSync(test, 'utf8'))
  trial.steps[0].input.pages = 40
  trial.steps[1].input.pages = 41
  trial.expect.layout = { sheets: 10, blanks: 0 }
  writeFileSync(test, JSON.stringify(trial))
  const red = check('--case', 'reject')
  assert.equal(red.ok, false, 'The old rule must fail the new requirement')
  const diff = red.reports?.[0]?.diff
  assert.equal(diff?.path, '$.steps[1].reject', JSON.stringify(red))
  assert.equal(diff.expected, 'INVALID_INPUT')
  assert.equal(diff.actual, 'accepted')
  console.log('EXPECTED FAILURE  ' + diff.path + ' · the old rule accepted 41 pages')

  const module = join(feature, 'mod.rs')
  const code = readFileSync(module, 'utf8')
  assert.equal(code.split('pages > 48').length, 2)
  writeFileSync(module, code.replace('pages > 48', 'pages > 40'))
  verify(10)
  console.log('PASS  40 pages accepted · 41 refused · previous plan kept · temporary copy removed on exit')
} finally {
  rmSync(cwd, { recursive: true, force: true })
}
