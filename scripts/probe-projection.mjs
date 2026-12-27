// Policy edits happen only in a disposable checkout. Derive expected columns
// from the previously reviewed test, never from an engine or renderer output.
import assert from 'node:assert/strict'

export function probeProjection({ read, write, kkwari, run }) {
  const contract = 'engine/features/press/contract.json'
  const checks = 'tests/controller/press.json'
  const selector = 'publication/reads/estimates.json'
  const original = JSON.parse(read(checks))
  const restricted = structuredClone(original)
  for (const row of restricted)
    if (!row.grants.includes('sourcing')) row.fields = row.fields.filter((key) => key !== 'packs')
  const spec = JSON.parse(read(contract))
  const source = JSON.parse(read(selector))
  const packs = spec.view.columns.find((c) => c.path === 'estimate.packs')
  const put = (file, value) => write(file, JSON.stringify(value))
  const report = []
  function check(name, expected, path, ...args) {
    const { data, status, ms } = kkwari('check', ...args)
    assert.equal(status, expected ? 1 : 0, name + ': ' + JSON.stringify(data.error))
    if (expected) {
      assert.equal(data.error.code, expected)
      assert.equal(data.error.path, path)
      assert.equal(data.error.file, 'reads/estimates.json')
      assert.equal(data.runs, 0)
      assert.equal(data.effects, 0)
    }
    report.push({
      name,
      ms,
      runs: data.runs,
      ...(data.error ? { error: data.error, effects: data.effects } : {}),
    })
    return data
  }
  const publicFields = ['copies', 'inks', 'sheets', 'impressions', 'printKrw', 'inkKrw', 'totalKrw']
  function documents() {
    const seen = []
    for (const page of ['print', 'print-en']) {
      const r = run('./kkwari', ['docs', 'read', page])
      assert.equal(r.status, 0, r.stdout.slice(0, 500))
      const doc = JSON.parse(r.stdout)
      assert.deepEqual(
        doc.columns.map((c) => c.name),
        publicFields,
      )
      for (const row of doc.rows) assert.deepEqual(Object.keys(row).sort(), [...publicFields].sort())
      const totals = doc.rows.map((row) => row.totalKrw)
      assert.deepEqual(totals, [19060, 28060])
      assert.doesNotMatch(r.stdout, /"packs"|"vendorId"|"receiptId"/)
      seen.push({ lang: doc.lang, fields: doc.columns.map((c) => c.name), totals })
    }
    assert.deepEqual(
      seen.map((s) => s.lang),
      ['ko', 'en'],
    )
    return seen
  }
  put(checks, restricted)
  spec.version++
  packs.grant = 'sourcing'
  put(contract, spec)
  assert.equal(check('focused policy', null, null, 'press').viewChecks, 8)
  check('old version', 'CONTRACT_MISMATCH', '$.reads.estimates.contract')
  source.contract = spec.version
  put(selector, source)
  check('restricted selection', 'PRIVATE_FIELD', '$.reads.estimates.fields[4]')
  source.fields = publicFields
  put(selector, source)
  const fixed = check('reviewed selection')
  const readout = fixed.publication.find((r) => r.action === 'press.estimate')
  assert.deepEqual(readout.pages.sort(), ['/en/print/', '/print/'])
  assert.deepEqual(readout.fields, publicFields)
  const before = documents()
  // Widening the business view must not enroll a column in an existing page.
  put(checks, original)
  packs.grant = 'public'
  source.contract = ++spec.version
  put(contract, spec)
  put(selector, source)
  check('expanded business view')
  const after = documents()
  assert.deepEqual(after, before)
  return { report, readout, before, after }
}
