// An available action tells us what the engine allows. Only a successful
// review of this request tells us what the person asked to confirm.
export function matchesReview(quantity, receipt, current) {
  if (!receipt?.revision || receipt.revision !== current?.revision) return false
  return [receipt, current].every(view => {
    const row = view.rows?.[0]
    return !view.busy && !view.code && !view.error && row?.confirmed === false &&
      row.seatCount !== undefined && String(row.seatCount) === String(quantity)
  })
}
