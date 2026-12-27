import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'

// Exercise the archive produced by npm run pack:framework. A stock read of
// 42 must stay 42. An edited rule adding one is always a mismatch, even when
// the byte count and timestamp match a previously verified source file.
test('installed CLI checks the exact Cargo and workflow inputs it used', async (t) => {
  const app = mkdtempSync(join(tmpdir(), 'kkwari workspace '))
  t.after(() => rmSync(app, { recursive: true, force: true }))
  const file = (path) => join(app, path)
  const read = (path) => readFileSync(file(path), 'utf8')
  const write = (path, data) => {
    mkdirSync(dirname(file(path)), { recursive: true })
    writeFileSync(file(path), data)
  }
  const run = (command, ...args) => execFileSync(command, args, { cwd: app, encoding: 'utf8' })
  const cli = file('node_modules/.bin/kkwari')
  const check = (edit = '') => {
    const result = spawnSync(cli, ['check', 'stock', '--brief'], {
      cwd: app,
      encoding: 'utf8',
      env: { ...process.env, EDIT_DURING_CHECK: edit, KKWARI_RELEASE: 'ambient' },
    })
    assert.ifError(result.error)
    const report = JSON.parse(result.stdout)
    assert.equal(result.status, report.ok ? 0 : 1, result.stderr)
    return report
  }
  const pass = () => {
    const report = check()
    assert.equal(report.ok, true, JSON.stringify(report))
    assert.equal(report.runs, 2)
    return report
  }

  const workspace = '[workspace]\nresolver="3"\nmembers=["host","prices","units"]\nexclude=["engine"]\n'
  write('Cargo.toml', workspace)
  for (const name of ['host', 'prices', 'units']) {
    write(name + '/Cargo.toml', '[package]\nname="' + name + '"\nversion="1.0.0"\nedition="2024"\n')
  }
  write('host/src/main.rs', 'fn main() {}')
  write('package.json', '{"name":"outside","private":true}')
  const archive = resolve(import.meta.dirname, '../../../dist/framework/kkwari-0.1.0.tgz')
  run('npm', 'install', '--save-dev', '--offline', '--ignore-scripts', '--no-audit', '--no-fund', archive)
  run(cli, 'init')
  run(cli, 'new', 'stock', '--api')
  run(cli, 'new', 'meter')
  run(cli, 'new', 'spare')
  const handler = 'engine/features/stock/mod.rs'
  const rules = 'engine/features/meter/rules.rs'
  const unrelated = 'engine/features/spare/rules.rs'
  const dependency = 'prices/src/lib.rs'
  const transitive = 'units/src/lib.rs'
  const config = '.cargo/config.toml'
  write(config, '[env]\nKKWARI_RELEASE={value="forced-version",force=true}\n# revision + 0\n')
  const contract = 'engine/features/stock/contract.json'
  write(contract, JSON.stringify({ ...JSON.parse(read(contract)), imports: ['meter'] }))
  for (const path of [rules, transitive, unrelated]) write(path, 'pub fn amount(n: u32) -> u32 { n + 0 }')
  write(dependency, 'pub fn amount(n: u32) -> u32 { measure::amount(n) + 0 }')
  write(
    handler,
    read(handler).replace(
      'self.item = Some(row);',
      [
        'let mut row = row;',
        'row.available = prices::amount(linked::meter::amount(row.available)) + 0;',
        'self.item = Some(row);',
      ].join('\n'),
    ),
  )
  write('host/Cargo.toml', read('host/Cargo.toml') + '\n[dependencies]\nkkwari-engine={path="../engine"}\n')
  write(
    'prices/Cargo.toml',
    read('prices/Cargo.toml') + '\n[dependencies]\nmeasure={path="../units",package="units"}\n',
  )
  write('engine/Cargo.toml', read('engine/Cargo.toml') + '\n[dependencies.prices]\npath="../prices"\n')
  const metadata = JSON.parse(run('cargo', 'metadata', '--format-version', '1', '--offline'))
  const names = metadata.packages.filter((pkg) => metadata.workspace_members.includes(pkg.id))
  assert.deepEqual(names.map((pkg) => pkg.name).sort(), ['host', 'prices', 'units'])
  assert.ok(metadata.packages.some((pkg) => pkg.name === 'kkwari-engine'))
  const parentLock = read('Cargo.lock')
  run('cargo', 'generate-lockfile', '--offline', '--manifest-path', 'engine/Cargo.toml')
  const lock = read('engine/Cargo.lock')

  await t.test('a stale app manifest cannot silently mislabel the installed engine', () => {
    for (const path of ['engine/Cargo.toml', 'engine/compiler/Cargo.toml']) {
      const original = read(path)
      try {
        write(path, original.replace('version = "0.1.0"', 'version = "0.0.1"'))
        run('cargo', 'generate-lockfile', '--offline', '--manifest-path', 'engine/Cargo.toml')
        const { error } = check()
        assert.equal(error?.code, 'ENGINE_VERSION_MISMATCH', path)
        assert.equal(error.file, path)
        assert.equal(error.expected, '0.1.0')
        assert.equal(error.actual, '0.0.1')
      } finally {
        write(path, original)
        write('engine/Cargo.lock', lock)
      }
    }
  })

  // A real fixture is loaded after Cargo has returned and before verdict.
  // Deterministic edits avoid timing assumptions and process polling.
  rmSync(file('engine/features/stock/fixture.json'))
  write(
    'engine/features/stock/fixture.mjs',
    `
    import { readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
    const file = process.env.EDIT_DURING_CHECK
    if (file) {
      const { mtime } = statSync(file)
      writeFileSync(file, readFileSync(file, 'utf8').replace('+ 0', '+ 1'))
      utimesSync(file, mtime, mtime)
    }
    if (process.env.KKWARI_RELEASE) throw new Error('ambient version leaked to fixture')
    export function createService() {
      return {
        revoke() {}, stats: () => ({}),
        handle: () => ({ kind: 'fact', api: 1, data: { itemId: 'ink', available: 42 } }),
      }
    }
  `,
  )

  const stamp = new Date('2020-01-01T00:00:00Z')
  const inputs = [handler, rules, dependency, transitive]
  for (const path of [...inputs, config, unrelated]) utimesSync(file(path), stamp, stamp)
  pass()
  await t.test('warm cache and engine version are independent of shell settings', () => {
    assert.equal(pass().rebuilt, false)
    const host = run('rustc', '-vV').match(/^host: (.*)$/m)[1]
    const binary = file('.kkwari/target/' + host + '/debug/kkwari-native')
    assert.equal(run(cli, '--version').trim(), '0.1.0')
    assert.equal(JSON.parse(run(binary, '--describe')).engineVersion, '0.1.0')
  })
  for (const path of inputs) {
    await t.test('same mtime and size, new bytes in ' + path, () => {
      const original = read(path)
      function replace(data) {
        assert.equal(Buffer.byteLength(data), Buffer.byteLength(original))
        write(path, data)
        utimesSync(file(path), stamp, stamp)
      }
      try {
        replace(original.replace('+ 0', '+ 1'))
        const changed = check()
        assert.equal(changed.error?.code, 'CASE_MISMATCH', JSON.stringify(changed))
        assert.equal(changed.error.expected, 42)
        assert.equal(changed.error.actual, 43)
        assert.equal(statSync(file(path)).mtimeMs, stamp.getTime())
      } finally {
        replace(original)
      }
      pass()
      assert.equal(pass().rebuilt, false)
    })
  }
  for (const path of [rules, dependency, transitive, config, unrelated]) {
    await t.test('edit during verification of ' + path, () => {
      const original = read(path)
      try {
        const changed = check(path)
        assert.notEqual(read(path), original)
        assert.equal(statSync(file(path)).mtimeMs, stamp.getTime())
        if (path === unrelated) {
          assert.equal(changed.ok, true, JSON.stringify(changed))
          assert.equal(pass().rebuilt, false)
        } else {
          assert.equal(changed.error?.code, 'SOURCE_CHANGED', JSON.stringify(changed))
        }
      } finally {
        write(path, original)
        utimesSync(file(path), stamp, stamp)
      }
      assert.equal(pass().rebuilt, false)
    })
  }
  await t.test('Cargo cannot force the identity of a different input set', () => {
    const original = read(config)
    try {
      write(config, original + 'KKWARI_APP_INPUTS={value="' + '0'.repeat(64) + '",force=true}\n')
      const report = check()
      assert.equal(report.error?.code, 'INPUT_TRACKING_REQUIRED', JSON.stringify(report))
    } finally {
      write(config, original)
    }
    pass()
  })
  assert.equal(read('engine/Cargo.lock'), lock)
  assert.equal(read('Cargo.lock'), parentLock)
  assert.equal(read('Cargo.toml'), workspace)
})
