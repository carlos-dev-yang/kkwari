// Local reference pricing service. Its credential is never accepted by a
// quote or publication client. The same database, not a session, links them.
import { randomUUID } from 'node:crypto'

const fact = (data) => ({ kind: 'fact', api: 1, data })
const fail = (code) => ({ kind: 'failure', code })

export function priceEditor(db, onChange) {
  db.exec(`CREATE TABLE IF NOT EXISTS changed(
    reference TEXT PRIMARY KEY, vendorId TEXT NOT NULL, unitKrw INTEGER NOT NULL,
    reviewed INTEGER NOT NULL, revision INTEGER NOT NULL
  ) STRICT;`)
  const read = db.prepare('SELECT vendorId, unitKrw, revision FROM offers,pricebook WHERE vendorId=?')
  const receipt = db.prepare('SELECT * FROM changed WHERE reference=?')
  const save = db.prepare(
    'INSERT INTO changed(reference,vendorId,unitKrw,reviewed,revision) VALUES(?,?,?,?,?)',
  )
  const set = db.prepare('UPDATE offers SET unitKrw=? WHERE vendorId=?')
  const drafts = new Map()
  function issue(row) {
    const reference = randomUUID()
    if (drafts.size >= 2048) drafts.delete(drafts.keys().next().value)
    drafts.set(reference, row)
    return reference
  }
  function apply(input) {
    const { reference, vendorId, unitKrw, revision } = input
    const prior = receipt.get(reference)
    if (prior) {
      return prior.vendorId === vendorId && prior.unitKrw === unitKrw && prior.reviewed === revision
        ? fact({ reference, vendorId, unitKrw, revision: prior.revision, applied: true })
        : fail('MISMATCHED_INPUT')
    }
    const draft = drafts.get(reference)
    if (!draft || draft.vendorId !== vendorId || draft.revision !== revision) return fail('MISMATCHED_INPUT')
    if (read.get(vendorId)?.revision !== revision || revision >= 4294967295) return fail('STALE_RESOURCE')
    set.run(unitKrw, vendorId)
    const row = read.get(vendorId)
    if (row.unitKrw !== unitKrw || row.revision !== revision + 1) throw Error('Pricebook invariant')
    save.run(reference, vendorId, unitKrw, revision, row.revision)
    return fact({ ...row, reference, applied: true })
  }
  return {
    drafts: () => drafts.size,
    transaction({ action, input }) {
      if (action === 'rates.read') {
        const row = read.get(input.vendorId)
        if (!row) return fail('NOT_FOUND')
        const reference = issue(row)
        return fact({ ...row, reference, applied: false })
      }
      if (action === 'rates.status') {
        const row = receipt.get(input.reference)
        if (!row) return fail('NOT_FOUND')
        const { vendorId, reference, unitKrw, revision } = row
        return fact({ vendorId, reference, unitKrw, revision, applied: true })
      }
      if (action !== 'rates.change') return fail('FORBIDDEN')
      db.exec('BEGIN IMMEDIATE')
      let result
      try {
        result = apply(input)
        db.exec('COMMIT')
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
      if (result.data?.applied && drafts.delete(input.reference)) {
        // An invalidation is only a hint to read again. It contains no values.
        try {
          onChange?.(Object.freeze({ source: 'pricebook', revision: result.data.revision }))
        } catch {
          /* the database has already committed */
        }
      }
      if (result.data?.applied) {
        const { vendorId, unitKrw, revision } = result.data
        // A duplicate delivery of a receipt is not proof of a current price.
        if (read.get(vendorId)?.revision !== revision) return fail('STALE_RESOURCE')
        result.data.nextReference = issue({ vendorId, unitKrw, revision })
      }
      return result
    },
    close: () => db.close(),
  }
}
