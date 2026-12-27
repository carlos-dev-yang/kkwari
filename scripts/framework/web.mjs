// Exercise an actual npm installation, outside the lab. Only the driver
// uses the lab's browser, peer packages, bundler and TypeScript checker.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { archiveName } from './release.mjs'
import { block } from './guides.mjs'

const repo = resolve(import.meta.dirname, '../..')
const work = mkdtempSync(join(tmpdir(), 'kkwari browser install '))
const project = join(work, 'print bench')
const tar = resolve(process.argv[2] ?? join(repo, 'dist/framework', archiveName))
const sdk = join(project, 'dist/kkwari')
const meter = join(work, 'meter only')
const run = (cmd, args) => execFileSync(cmd, args, { cwd: project, encoding: 'utf8', timeout: 240000 })
const drive = (env, name, ...args) =>
  execFileSync(process.execPath, [join(repo, name), ...args], {
    env,
    cwd: repo,
    stdio: 'inherit',
    timeout: 240000,
  })
const test = (...args) => drive(process.env, ...args)
const cli = (...args) => {
  const report = JSON.parse(run(join(project, 'node_modules/.bin/kkwari'), args))
  assert.equal(report.ok, true)
  return report
}
try {
  for (const name of ['package.json', 'index.html', 'app.mjs', 'style.css', 'server.mjs'])
    cpSync(join(repo, 'examples/standalone', name), join(project, name))
  for (const name of ['index.html', 'app.mjs', 'views.mjs', 'style.css'])
    cpSync(join(repo, 'examples/renderers', name), join(project, 'renderers', name))
  run('npm', ['install', '--save-dev', '--offline', '--ignore-scripts', '--no-fund', '--no-audit', tar])
  const lock = JSON.parse(readFileSync(join(project, 'package-lock.json'), 'utf8'))
  assert.deepEqual(Object.keys(lock.packages), ['', 'node_modules/kkwari'])
  cli('init')
  cli('new', 'meter')
  const first = cli('build', '--brief')
  assert.deepEqual(first.modules, ['meter'])
  cpSync(sdk, meter, { recursive: true })
  // Mutate only the UI in a disposable installed project. The Rust cases and
  // generated files stay untouched. Building the engine cannot catch a DOM typo.
  const wrong = join(project, 'wrong-count')
  cpSync(join(project, 'renderers'), wrong, { recursive: true })
  const view = join(wrong, 'views.mjs')
  const source = readFileSync(view, 'utf8')
  const assignment = 'count.value = state.text'
  assert.equal(source.split(assignment).length, 2, 'Update the DOM mutation for the current sample')
  writeFileSync(view, source.replace(assignment,
    "count.value = state.text === '—' ? '—' : String(Number(state.text) + 1)"))
  const afterUiChange = cli('build', '--brief')
  assert.equal(afterUiChange.changed, false)
  assert.equal(afterUiChange.wasmSha256, first.wasmSha256)
  cli('new', 'stock', '--api')
  const second = cli('build', '--brief')
  assert.deepEqual(second.modules, ['meter', 'stock'])
  assert.equal(second.runs, 24)
  assert.notEqual(first.wireId, second.wireId)
  assert.notEqual(first.wasmSha256, second.wasmSha256)
  const automation = block(join(repo, 'docs/framework/README.md'), 'js', 'import { check, build }')
  writeFileSync(
    join(project, 'automation.mjs'),
    automation + '\nconsole.log(JSON.stringify({ focused, result }))',
  )
  const { focused, result } = JSON.parse(run(process.execPath, ['automation.mjs']))
  assert.equal(focused.cases, 1)
  assert.equal(result.wasmSha256, second.wasmSha256)
  assert.equal(result.changed, false)
  for (const name of ['application.mts', 'flows.mts'])
    cpSync(join(repo, 'packages/kkwari/test', name), join(project, name))
  test(
    'node_modules/typescript/bin/tsc',
    '--noEmit',
    '--strict',
    '--noUncheckedIndexedAccess',
    '--exactOptionalPropertyTypes',
    '--target',
    'ES2023',
    '--module',
    'NodeNext',
    '--lib',
    'ES2023,DOM,DOM.Iterable',
    '--typeRoots',
    join(project, 'types'),
    join(project, 'application.mts'),
    join(project, 'flows.mts'),
  )
  const names = (process.env.KKWARI_BROWSERS ?? 'chromium').split(',')
  const separate = process.platform === 'darwin' && names.includes('firefox')
  const direct = names.filter((name) => !separate || name !== 'firefox')
  if (direct.length)
    drive(
      { ...process.env, KKWARI_BROWSERS: direct.join(',') },
      'packages/kkwari/test/renderers.mjs',
      project,
      meter,
    )
  if (separate) test('scripts/client/mac-firefox.mjs', '--framework', project, meter)
  test('packages/kkwari/test/sdk-browser.mjs', sdk, meter)
  test('packages/kkwari/test/headless-browser.mjs')
  const rest = direct.filter((name) => name !== 'installed-firefox')
  if (rest.length || !separate) test('packages/kkwari/test/reads-browser.mjs', tar, rest.join(',') || 'chromium')
  if (separate) test('scripts/client/mac-firefox.mjs', '--framework-rest', tar, 'firefox')
  test('examples/standalone/test/browser.mjs', project)
  test('examples/standalone/test/startup.mjs', meter)
  console.log(
    JSON.stringify({ ok: true, installed: 'kkwari', meter: first.wasmBytes, combined: second.wasmBytes }),
  )
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 3 })
}
