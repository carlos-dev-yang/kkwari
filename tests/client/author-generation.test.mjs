// The independent order panel reads totalKrw. After that column is removed,
// the panel must fail, even if the editor saved while Cargo was running.
import assert from 'node:assert/strict'
import child from 'node:child_process'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { join } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { disposable } from '../../scripts/disposable.mjs'

// Observe the real compiler and filesystem, with deterministic edit times.
// The test never provides a catalogue, stamp or generated declaration.
async function intercept(t, owner, method, replace, run) {
  const hook = t.mock.method(owner, method, replace(owner[method]))
  syncBuiltinESMExports()
  try {
    return await run()
  } finally {
    hook.mock.restore()
    syncBuiltinESMExports()
  }
}

test('only publish declarations for the precise Rust inputs', async (t) => {
  const lab = disposable()
  t.after(() => lab.close())
  // The OS temporary directory can be an alias. Node resolves module URLs
  // to real paths before TypeScript reads the SDK.
  const dir = fs.realpathSync(lab.dir)
  const contract = 'engine/features/market/contract.json'
  const output = 'client/contracts.mts'
  const panel = ['--check', 'tests/client/author-panel.mjs']
  const original = lab.read(contract)
  const prior = lab.read(output)
  const next = JSON.parse(original)
  const path = 'storefront.totalKrw'
  assert.ok(next.view.columns.some((c) => c.path === path))
  next.version++
  next.view.columns = next.view.columns.filter((c) => c.path !== path)
  next.view.omit.push(path)
  const edit = () => lab.write(contract, JSON.stringify(next))
  const restore = () => lab.write(contract, original)
  const tool = (name) => import(pathToFileURL(join(dir, 'scripts/client/' + name + '.mjs')))
  const { verifyTypes } = await tool('types')
  const { checkSources } = await tool('author')
  const ui = (...args) => JSON.parse(lab.run('./kkwari', ['ui', ...args]).stdout)
  const files = () => fs.readdirSync(join(dir, 'client')).sort()
  const initial = files()

  async function concurrent(mode, before, after) {
    let reads = 0
    await intercept(t, child, 'spawnSync', (spawn) => (cmd, args, options) => {
      assert.equal(cmd, 'cargo')
      assert.ok(args.includes('kkwari-catalog'))
      before?.()
      const result = spawn(cmd, args, options)
      assert.equal(result.status, 0, result.stderr)
      reads++
      after()
      return result
    }, () => {
      assert.throws(() => verifyTypes(mode), {
        diagnostic: { code: 'CONTRACT_CHANGED', file: contract, retry: 'npm run generate:types:client' },
      })
    })
    assert.equal(reads, 1)
    assert.equal(lab.read(output), prior)
    assert.deepEqual(files(), initial)
  }

  try {
    await concurrent('--write', undefined, edit)
    assert.throws(() => verifyTypes('--check'), /stale/i)
    assert.throws(() => verifyTypes('--rust'), /stale/i)
    assert.equal(ui('shop', 'totalKrw').error.code, 'UNKNOWN_MEMBER')
    assert.equal(ui(...panel).error.code, 'STALE_TYPES')
  } finally {
    restore()
  }

  // A read before and another after Cargo would both see the old contract.
  // Only the compiler saw the intervening saved version.
  for (const mode of ['--write', '--rust']) await concurrent(mode, edit, restore)
  verifyTypes('--check')
  assert.equal(ui(...panel).ok, true)

  edit()
  // Fail precisely at replacement. No partial declaration or temporary file
  // may survive and the existing file must remain readable throughout.
  await intercept(t, fs, 'renameSync', () => () => {
    assert.equal(lab.read(output), prior)
    throw new Error('REPLACEMENT_DENIED')
  }, () => assert.throws(() => verifyTypes('--write'), /REPLACEMENT_DENIED/))
  assert.equal(lab.read(output), prior)
  assert.deepEqual(files(), initial)
  restore()

  // The old SDK and the replacement are each valid in isolation. If the
  // TypeScript program loaded the old file, it cannot approve the new one.
  const entry = join(dir, panel[1])
  let checking = false
  let saved = false
  const checked = await intercept(t, fs, 'readFileSync', (read) => (file, ...args) => {
    const data = read(file, ...args)
    if (file === entry) checking = true
    if (checking && !saved && file === join(dir, output)) {
      saved = true
      edit()
      verifyTypes('--write')
    }
    return data
  }, () => checkSources([entry]).catch((error) => error.diagnostic ?? error))
  assert.equal(saved, true, 'the SDK must be replaced while TypeScript reads it')
  assert.equal(checked.code, 'STALE_TYPES')
  verifyTypes('--check')
  verifyTypes('--rust')
  const missing = ui(...panel).error
  assert.equal(missing.code, 'TS2339')
  assert.match(missing.detail, /\btotalKrw\b/)
  restore()
  verifyTypes('--write')
  assert.equal(lab.read(output), prior)
  assert.deepEqual(files(), initial)

  // Even a registration-only save after staging must preserve the previous
  // public declaration. Use a different valid contract to make a swap visible.
  const registration = 'client/registration.mjs'
  const registered = lab.read(registration)
  edit()
  let reordered = false
  try {
    await intercept(t, fs, 'writeFileSync', (write) => (file, ...args) => {
      const result = write(file, ...args)
      if (String(file).includes('client/.contracts-') && !reordered) {
        reordered = true
        lab.write(registration, registered + '\nroom.slots.reverse()\n')
      }
      return result
    }, () => assert.throws(() => verifyTypes('--write'), {
      diagnostic: { code: 'STALE_GENERATOR', file: registration, retry: 'npm run generate:types:client' },
    }))
    assert.equal(reordered, true)
    assert.equal(lab.read(output), prior)
    assert.deepEqual(files(), initial)
  } finally {
    lab.write(registration, registered)
    restore()
  }

  // A long-running checker must not keep trusting its loaded generator
  // after the on-disk authoring rules change.
  const generator = 'scripts/client/types.mjs'
  lab.write(generator, lab.read(generator) + '\n')
  assert.throws(() => verifyTypes('--check'), /STALE_GENERATOR/)
})
