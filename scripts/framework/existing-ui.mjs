// Optional consumer test with the real UI packages in an app outside this checkout.
// npm works from a populated metadata cache. No registry fallback or install hooks.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { serve } from '../../docs/site/test/local.mjs'
import { checkCounter } from '../../examples/renderers/test/browser.mjs'
import { launch } from '../browser.mjs'
import { archiveName } from './release.mjs'

const repo = resolve(import.meta.dirname, '../..')
const tarball = resolve(process.argv[2] ?? join(repo, 'dist/framework', archiveName))
const app = mkdtempSync(join(tmpdir(), 'existing UI '))
const lock = () => JSON.parse(readFileSync(join(app, 'package-lock.json'), 'utf8')).packages
const exec = (cmd, ...args) => execFileSync(cmd, args, {
  cwd: app, encoding: 'utf8', timeout: 240000, stdio: ['ignore', 'pipe', 'inherit'],
  env: { ...process.env, npm_config_offline: 'true', npm_config_ignore_scripts: 'true',
    npm_config_audit: 'false', npm_config_fund: 'false', npm_config_update_notifier: 'false' },
})
const npm = (...args) => exec('npm', ...args)
const cli = (...args) => {
  const report = JSON.parse(exec(join(app, 'node_modules/.bin/kkwari'), ...args))
  assert.equal(report.ok, true)
  return report
}
const { dependencies, devDependencies } = JSON.parse(readFileSync(join(repo, 'package.json')))
const ui = ['react', 'react-dom', 'vue']
const specs = ui.map(name => name + '@' + dependencies[name])
try {
  for (const name of ['index.html', 'app.mjs', 'views.mjs', 'style.css', 'package.json', 'build.mjs'])
    copyFileSync(join(repo, 'examples/renderers', name), join(app, name))
  npm('install', '--save-exact', ...specs)
  npm('install', '--save-dev', '--save-exact', 'esbuild@' + devDependencies.esbuild)
  const before = lock()
  const known = Object.keys(before).filter(Boolean)
  mkdirSync(join(app, 'vendor'))
  copyFileSync(tarball, join(app, 'vendor', archiveName))
  npm('install', '--save-dev', './vendor/' + archiveName)
  const after = lock()
  assert.deepEqual(Object.keys(after).sort(), [...known, '', 'node_modules/kkwari'].sort())
  for (const key of known) assert.deepEqual(after[key], before[key], key + ' changed during CLI install')
  npm('ci')
  for (const name of ui)
    assert.equal(JSON.parse(readFileSync(join(app, 'node_modules', name, 'package.json'))).version, dependencies[name])
  cli('init')
  cli('new', 'meter')
  assert.equal(cli('check', 'meter', '--brief').runs, 6)
  npm('run', 'build')
  const dist = join(app, 'dist')
  const files = readdirSync(dist, { recursive: true, withFileTypes: true })
    .filter(f => f.isFile()).map(f => relative(dist, join(f.parentPath, f.name)))
  const server = await serve(dist, files)
  let browser
  try {
    browser = await launch('chromium')
    const page = await browser.newPage()
    page.setDefaultTimeout(6000)
    const errors = []
    page.on('pageerror', error => errors.push(error.name))
    page.on('response', r => { if (r.status() >= 400) errors.push(r.status()) })
    assert.equal((await page.goto(server.url + 'index.html')).status(), 200)
    await checkCounter({ run: fn => page.evaluate(fn), click: selector => page.locator(selector).click() })
    assert.deepEqual(errors, [])
    console.log(JSON.stringify({
      ok: true, node: process.version, npm: npm('--version').trim(), chromium: browser.version(),
      ui: specs, esbuild: devDependencies.esbuild, preserved: known.length,
      archiveSha256: createHash('sha256').update(readFileSync(join(app, 'vendor', archiveName))).digest('hex'),
    }))
  } finally {
    server.close()
    await browser?.close()
  }
} finally {
  rmSync(app, { recursive: true, force: true, maxRetries: 3 })
}
