import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
// Compare two trusted local builds at the 0.1 → 0.2 boundary. Never invoke
// an executable from a directory passed to this data-only comparison.
const [before, after, ...extra] = process.argv.slice(2)
if (!before || !after || extra.length)
  throw Error('Usage: node scripts/open-source/compare.mjs <prior-directory> <candidate-directory>')
const read = (name) => JSON.parse(readFileSync(name, 'utf8'))
const checks = [before, after].map((folder) => {
  const { buildMs, validationMs, elapsedMs, rebuilt, ...result } = read(join(folder, 'checks.json'))
  assert.equal(result.ok, true)
  assert.ok(result.cases > 0 && result.commands > 0 && result.modules.length > 0)
  assert.equal(result.cases, result.reports.length)
  assert.ok(result.reports.every((r) => r.ok === true && r.runs === 3 && r.mismatches.length === 0))
  assert.equal(result.runs, result.cases * 3)
  return result
})
const specs = [before, after].map((folder) => read(join(folder, 'contract.json')))
assert.deepEqual(
  specs.map((s) => s.engineVersion),
  ['0.1.0', '0.2.0'],
)
assert.deepEqual({ ...specs[0], engineVersion: specs[1].engineVersion }, specs[1])
assert.deepEqual(checks[0], checks[1])
assert.equal(specs[0].commands.length, checks[0].commands)
assert.match(specs[0].wireId, /^[a-f0-9]{16}$/)
const { modules, commands, cases: scenarios, viewChecks, runs, effects } = checks[1]
console.log(
  JSON.stringify({
    ok: true,
    wireId: specs[1].wireId,
    modules,
    commands,
    scenarios,
    viewChecks,
    runs,
    effects,
  }),
)
