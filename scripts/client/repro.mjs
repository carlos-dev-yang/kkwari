// Compare two fresh, differently named checkout roots. Neither consumes
// the developer's Cargo target nor the other one's output.
import assert from 'node:assert/strict'
import { root } from '../../node/paths.mjs'
import { fingerprint } from './fingerprint.mjs'
import { disposable } from '../disposable.mjs'
import { machine } from '../stats.mjs'

function build(longPath) {
  const copy = disposable({ longPath })
  try {
    const run = copy.run(process.execPath, ['scripts/client/build.mjs'])
    assert.equal(run.status, 0, run.stderr)
    const info = JSON.parse(run.stdout)
    const before = fingerprint(copy.dir)
    assert.equal(Object.keys(before.modules).length, 4)
    assert.equal(
      info.modules.every((m) => m.rebuilt),
      true,
    )
    if (longPath) {
      // Leave the source and the checked-in SDK annotations untouched.
      // A mismatch with the particular instrumented Cargo result must
      // independently stop assembly, even when the editor stamp still fits.
      const compiler = 'scripts/client/wasm.mjs'
      const pristine = copy.read(compiler)
      const divergent = pristine.replace(
        '\n    catalog,\n',
        "\n    catalog: { ...catalog, commands: catalog.commands.map(c => c.action === 'market.order' ? {...c, access: 'read'} : c) },\n",
      )
      assert.notEqual(divergent, pristine)
      copy.write(compiler, divergent)
      assert.equal(copy.run(process.execPath, ['scripts/client/types.mjs', '--check']).status, 0)
      const mismatch = copy.run(process.execPath, ['scripts/client/build.mjs'])
      assert.notEqual(mismatch.status, 0)
      assert.match(mismatch.stderr, /Stale client\/contracts\.mts/)
      assert.deepEqual(fingerprint(copy.dir), before)
      copy.write(compiler, pristine)
      for (const [file, badImport, code] of [
        ['client/contracts.mts', '// stale client declarations', /Stale client\/contracts\.mts/],
        ['engine/features/market/contract.json', ' ', /Stale client\/contracts\.mts/],
        [
          'client/sdk.mjs',
          "import { browserIO } from './io.mjs'; globalThis.mistake = browserIO",
          /UI_IMPORTS_WORKER client\/io.mjs/,
        ],
        [
          'client/entry.mjs',
          "import { browserIO } from './io.mjs'; globalThis.mistake = browserIO",
          /UI_IMPORTS_WORKER client\/io.mjs/,
        ],
        ['client/worker.mjs', "import { h } from 'vue'; globalThis.mistake = h", /WORKER_IMPORTS_UI/],
      ]) {
        const source = copy.read(file)
        copy.write(file, source + '\n' + badImport + '\n')
        const rejected = copy.run(process.execPath, ['scripts/client/build.mjs'])
        assert.notEqual(rejected.status, 0)
        assert.match(rejected.stderr, code)
        assert.deepEqual(fingerprint(copy.dir), before)
        copy.write(file, source)
      }
      const file = 'engine/features/market/mod.rs'
      copy.write(file, copy.read(file) + '\ninvalid rust!\n')
      const broken = copy.run(process.execPath, ['scripts/client/build.mjs'])
      assert.notEqual(broken.status, 0)
      assert.match(broken.stderr, /market/)
      assert.deepEqual(fingerprint(copy.dir), before, 'a failed build must not mutate any served asset')
    }
    return { product: before, ms: run.ms }
  } finally {
    copy.close()
  }
}
const first = build(false)
const second = build(true)
const checkout = fingerprint(root)
for (const build of [first, second])
  assert.deepEqual(build.product, checkout, 'Go and all client files must reproduce in every checkout')
console.log(
  JSON.stringify(
    {
      ok: true,
      machine: machine(),
      buildMs: [first.ms, second.ms],
      rebuilt: [first.product, second.product],
      rejectedBuildIntact: true,
      rejectedImports: ['UI_IMPORTS_WORKER', 'WORKER_IMPORTS_UI'],
      rejectedStale: ['consumer', 'contract', 'compiled-projection'],
      ...checkout,
    },
    null,
    2,
  ),
)
