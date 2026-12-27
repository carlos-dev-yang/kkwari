// Local packages model installed versions for npm's dependency resolver.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('installing the CLI preserves the app’s UI dependencies through npm ci', async t => {
  const { file } = JSON.parse(execFileSync(process.execPath, [join(import.meta.dirname, 'pack.mjs'), '--brief']))
  for (const versions of [
    { react: '17.0.2' }, { vue: '2.7.16' }, { react: '17.0.2', vue: '2.7.16' },
    { react: '18.2.0' }, { vue: '3.3.0' },
  ]) {
    const specs = Object.entries(versions).map(([name, version]) => ({ name, version, private: true }))
    await t.test(specs.map(s => s.name + '@' + s.version).join(' + '), sub => {
      const work = mkdtempSync(join(tmpdir(), 'kkwari existing app-'))
      sub.after(() => rmSync(work, { recursive: true, force: true }))
      const ui = join(work, 'ui')
      const app = join(work, 'app')
      const vendor = join(app, 'vendor')
      mkdirSync(ui)
      mkdirSync(vendor, { recursive: true })
      const npm = (cwd, ...args) => execFileSync('npm', [
        ...args, '--offline', '--ignore-scripts', '--no-audit', '--no-fund', '--workspaces=false',
      ], {
        cwd, timeout: 30000, stdio: 'pipe',
        env: {
          PATH: process.env.PATH, HOME: work, TMPDIR: work, npm_config_update_notifier: 'false',
          npm_config_userconfig: join(work, 'user.npmrc'),
          npm_config_globalconfig: join(work, 'global.npmrc'),
          npm_config_cache: join(work, args[0] === 'ci' ? 'fresh-cache' : 'cache'),
        },
      })
      const json = path => JSON.parse(readFileSync(join(app, path)))
      const dependencies = {}
      for (const spec of specs) {
        writeFileSync(join(ui, 'package.json'), JSON.stringify(spec))
        npm(ui, 'pack', '--pack-destination', vendor)
        dependencies[spec.name] = 'file:vendor/' + spec.name + '-' + spec.version + '.tgz'
      }
      writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'consumer', private: true, dependencies }))
      npm(app, 'install')
      const locked = json('package-lock.json').packages
      const keys = specs.map(spec => 'node_modules/' + spec.name)
      for (const spec of specs) {
        const key = 'node_modules/' + spec.name
        assert.equal(locked[key].version, spec.version)
        assert.deepEqual(json(key + '/package.json'), spec)
      }
      copyFileSync(file, join(vendor, 'kkwari.tgz'))
      npm(app, 'install', '--save-dev', './vendor/kkwari.tgz')
      function verify(dev = true) {
        assert.deepEqual(json('package.json').dependencies, dependencies)
        const { packages } = json('package-lock.json')
        for (const spec of specs) {
          const key = 'node_modules/' + spec.name
          assert.deepEqual(packages[key], locked[key], key + ' lock entry changed')
          assert.deepEqual(json(key + '/package.json'), spec)
        }
        assert.deepEqual(Object.keys(packages).sort(), ['', 'node_modules/kkwari', ...keys].sort())
        if (dev) assert.equal(json('node_modules/kkwari/package.json').version, '0.1.0')
        else assert.equal(existsSync(join(app, 'node_modules/kkwari')), false)
      }
      verify()
      npm(app, 'ci')
      verify()
      // npm 11.6.2 also classified a direct UI dependency as an optional
      // peer. Omitting peers then removed the app's only copy from disk.
      npm(app, 'ci', '--omit=peer')
      verify()
      npm(app, 'ci', '--omit=dev', '--omit=peer')
      verify(false)
    })
  }
})
