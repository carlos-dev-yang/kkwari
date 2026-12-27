import '../../node/env.mjs'
// macOS 27 diagnosis only. No edits to the Playwright cache, normal profiles, OS or browser permissions.
// Create an independent test app identity in a temporary bundle using Mozilla's -app option.
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  cpSync,
  rmSync,
  rmdirSync,
  existsSync,
  constants,
  realpathSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { resolve, join } from 'node:path'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
assert.equal(process.platform, 'darwin', 'macOS only')
const require = createRequire(resolve('package.json'))
const lib = require.resolve('playwright')
const executable = realpathSync(require(lib).firefox.executablePath())
const bundle = resolve(executable, '../../..')
assert.match(bundle, /\/Nightly\.app$/)
const separate = mkdtempSync(join(tmpdir(), 'kkwari-isolated-pw-'))
const dest = join(separate, 'Nightly.app')
const name = 'KkwariCheck' + randomUUID().replaceAll('-', '')
const cleanable = ['Caches', 'Application Support'].map((sub) => join(homedir(), 'Library', sub, name))
assert.ok(cleanable.every((d) => !existsSync(d)))
const args = process.argv.slice(2)
const started = performance.now()
try {
  cpSync(bundle, dest, { recursive: true, mode: constants.COPYFILE_FICLONE, verbatimSymlinks: true })
  const resource = join(dest, 'Contents/Resources')
  const ini = readFileSync(join(resource, 'application.ini'), 'utf8')
  assert.match(ini, /^Name=Firefox$/m)
  assert.match(ini, /^Vendor=Mozilla$/m)
  const cfg = ini.replace(/^Name=Firefox$/m, 'Name=' + name).replace(/^Vendor=Mozilla$/m, 'Vendor=' + name)
  writeFileSync(join(resource, 'browser/application.ini'), cfg, { flag: 'wx' })
  const command = join(separate, 'start-test')
  writeFileSync(
    command,
    [
      '#!/bin/sh',
      'set -eu',
      'BASE="$(dirname "$0")/Nightly.app/Contents"',
      'exec "$BASE/MacOS/firefox" -app "$BASE/Resources/browser/application.ini" "$@"',
      '',
    ].join('\n'),
    { mode: 0o700 },
  )
  const adapter = join(separate, 'isolated.cjs')
  writeFileSync(
    adapter,
    'const {firefox}=require(' +
      JSON.stringify(lib) +
      ')\nmodule.exports={firefox:{launch: opts=>firefox.launch({...opts,executablePath:' +
      JSON.stringify(command) +
      '})}}\n',
  )
  const suites = new Map([
    ['--framework', 'packages/kkwari/test/renderers.mjs'],
    ['--framework-rest', 'packages/kkwari/test/reads-browser.mjs'],
    ['--club', 'scripts/club/verify.mjs'],
    ['--club-mixed', 'scripts/club/mixed.mjs'],
    ['--club-renderers', 'scripts/club/renderers.mjs'],
    ['--site', 'docs/site/test/browser.mjs'],
    ['--site-feedback', 'docs/site/test/feedback.mjs'],
  ])
  const test = suites.has(args[0])
    ? [suites.get(args[0]), ...args.slice(1)]
    : ['scripts/client/verify.mjs', ...args]
  console.error(
    'Playwright Firefox · temporary app-data name · preparation',
    Math.round(performance.now() - started) + 'ms',
  )
  const job = spawnSync(process.execPath, test, {
    env: { ...process.env, KKWARI_BROWSERS: 'firefox', KKWARI_PLAYWRIGHT_FIREFOX: adapter },
    stdio: 'inherit',
  })
  if (job.error) throw job.error
  process.exitCode = job.status ?? 1
} finally {
  rmSync(separate, { recursive: true, force: true })
  // Remove only empty directories created under our new random app name.
  for (const d of cleanable) {
    try {
      rmdirSync(d)
    } catch (e) {
      if (e.code !== 'ENOENT') console.error('Non-empty test folder left intact:', d)
    }
  }
}
