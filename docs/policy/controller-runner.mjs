// Appended after the existing paired fixture's open() in the temporary tree.
// No change is made to its actor, engine, workflow, command gate or inputs.
import { compilePlan } from '../publication/plan.mjs'
import { access } from './paired-policy.mjs'
import requirements from './paired-task.json' with { type: 'json' }

function hostFields(grants) {
  const fields = grants.includes('sourcing') ? [...basic, 'vendorId'] : basic
  return fields.filter((key) => key !== 'packs' || access === 'public' || grants.includes(access))
}
export async function probe() {
  const [arm, mode] = process.argv.slice(2)
  let calls = 0
  let read
  const result = { passed: 0 }
  try {
    // The B+ host is allowed the same preflight guarantees when it has
    // implemented them. It need not deliberately rely on runtime failures.
    if (arm === 'B+' && access !== 'public' && !manifest.modules.press.view.grants.includes(access))
      return { calls, error: { code: 'INVALID_GRANT', path: '$.host.packs' } }
    if (mode !== 'roles') {
      const plan = compilePlan()
      read = plan.reads.estimates
      if (mode === 'plan-only') return { calls, stillSelected: read.fields.includes(requirements.field) }
      if (arm === 'B+') {
        const visible = hostFields([])
        const i = read.fields.findIndex((key) => !visible.includes(key))
        if (i >= 0)
          return { calls, error: { code: 'PRIVATE_FIELD', path: '$.reads.estimates.fields[' + i + ']' } }
      }
      assert.deepEqual(read.fields, requirements.public)
    }
    for (const [i, row] of expected.entries()) {
      const app = await open(arm, 'native', row)
      try {
        calls++
        const view = await app.call(requirements.action, estimate)
        const keys = view.columns.map((c) => c.name)
        assert.equal(view.rows[0].totalKrw, 19060)
        assert.deepEqual(Object.keys(view.rows[0]).sort(), [...keys].sort())
        assert.deepEqual(
          view.actions.map((c) => c.action),
          row.actions,
        )
        const canSave = row.actions.includes('press.save')
        calls++
        try {
          await app.call('press.save')
          assert.equal(canSave, true)
        } catch (e) {
          assert.equal(e.code, 'NOT_ALLOWED')
          assert.equal(canSave, false)
        }
        if (JSON.stringify(row.fields) === JSON.stringify(keys)) result.passed++
        else {
          const j = keys.findIndex((k, n) => row.fields[n] !== k)
          const n = j < 0 ? keys.length : j
          result.diff ??= { path: '$[' + i + '].fields[' + n + ']', expected: row.fields[n], actual: keys[n] }
        }
      } finally {
        await app.close()
      }
    }
    if (read) {
      result.published = []
      for (const [i, example] of read.inputs.entries()) {
        const app = await open(arm, 'native', { scope: 'public', grants: [], readOnly: true })
        try {
          calls++
          const view = await app.call(read.action, example)
          const fields = Object.fromEntries(
            read.fields.map((k) => {
              assert.ok(Object.hasOwn(view.rows[0], k))
              return [k, view.rows[0][k]]
            }),
          )
          assert.deepEqual(Object.keys(fields), requirements.public)
          assert.equal(fields.totalKrw, requirements.examples[i].totalKrw)
          result.published.push(fields.totalKrw)
        } finally {
          await app.close()
        }
      }
    }
    return { calls, ...result }
  } finally {
    pool.close()
  }
}
