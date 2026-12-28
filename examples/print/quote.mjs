// In the installed app, the CLI and MCP both supply a receipt and a fresh read.
// Use the revision of that exact review for the next action.
import { realpathSync } from 'node:fs'
import { isDeepStrictEqual, parseArgs } from 'node:util'

export async function quoteTool({ get, send }) {
  let view = await get()
  return async (action, input) => {
    if (!view.revision || view.busy) return { error: { code: 'STALE_VIEW' } }
    if (!view.actions?.some(a => a.action === action)) return { error: { code: 'NOT_ALLOWED' } }
    const receipt = await send(view, action, input)
    if (receipt.error) return { error: receipt.error }
    const current = await get()
    if (!receipt.revision || receipt.revision === view.revision || receipt.revision !== current.revision)
      return { error: { code: 'STALE_VIEW' } }
    if (current.busy || !Array.isArray(current.actions) || current.rows?.length !== 1 || !isDeepStrictEqual(receipt, current))
      return { error: { code: 'INCONSISTENT_REVIEW' } }
    view = current
    return { row: view.rows[0], actions: view.actions.map(a => a.action), code: view.code }
  }
}

const amount = n => Number.isSafeInteger(n) && n >= 0
const validMinimum = (n, quantity) => n === undefined || (Number.isSafeInteger(n) && n > 0 && n <= quantity)

// Rust supplies the offer. Only the customer can authorize fewer prints.
export function decide(row, minimumQuantity) {
  const { maxAffordableQuantity: max, alternativeTotalKrw: total, alternativeShippingKrw: shipping } = row
  if (row.reason !== 'BUDGET_EXCEEDED' || row.retryable !== false || !amount(row.minimumTotalKrw) || !amount(max) ||
      max >= row.quantity || row.totalKrw <= row.budgetKrw) return 'invalidOffer'
  if (!max) return total === undefined && shipping === undefined && row.minimumTotalKrw > row.budgetKrw
    ? 'noneAffordable' : 'invalidOffer'
  if (!amount(total) || !amount(shipping) || shipping > total || (max === 1 && total !== row.minimumTotalKrw) ||
      total < row.minimumTotalKrw || total > row.budgetKrw) return 'invalidOffer'
  if (minimumQuantity === undefined || minimumQuantity === row.quantity) return 'exactOnly'
  return max < minimumQuantity ? 'belowMinimum' : 'review'
}

export async function quote(submit, input, { minimumQuantity, confirm = false } = {}) {
  const steps = []
  const finish = decision => ({ decision, steps })
  const stop = (error = { code: 'INCONSISTENT_REVIEW' }) => ({ ...finish('stopped'), error })
  async function step(action, input = {}) {
    const result = await submit(action, input)
    steps.push({ action, input, ...result })
    return result
  }
  const matches = (row, quantity) => row?.confirmed === false && row.quantity === quantity &&
    row.budgetKrw === input.budgetKrw && amount(row.totalKrw) && amount(row.shippingKrw) &&
    amount(row.subtotalKrw) && row.subtotalKrw + row.shippingKrw === row.totalKrw

  if (!validMinimum(minimumQuantity, input.quantity)) return stop({ code: 'INVALID_MINIMUM' })
  let review = await step('quote.review', input)
  if (review.error) return stop(review.error)
  if (!matches(review.row, input.quantity)) return stop()
  if (review.code === 'UNAVAILABLE') {
    const offer = review.row
    if (!isDeepStrictEqual(review.actions, ['quote.review'])) return stop()
    const decision = decide(offer, minimumQuantity)
    if (decision !== 'review') return finish(decision)

    // One new review, with the original budget. Never follow a second offer.
    const quantity = offer.maxAffordableQuantity
    review = await step('quote.review', { quantity, budgetKrw: input.budgetKrw })
    if (review.error) return stop(review.error)
    if (!matches(review.row, quantity) || review.row.totalKrw !== offer.alternativeTotalKrw ||
        review.row.shippingKrw !== offer.alternativeShippingKrw) return stop()
  }
  if (review.code || review.row.reason || review.row.maxAffordableQuantity !== undefined ||
      review.row.totalKrw > input.budgetKrw ||
      !review.actions.includes('quote.confirm')) return stop()
  if (confirm !== true) return finish('review')

  const result = await step('quote.confirm')
  if (result.error) return stop(result.error)
  if (result.code || !isDeepStrictEqual(result.row, { ...review.row, confirmed: true })) return stop()
  return finish('confirmed')
}

function options() {
  const { positionals, values, tokens } = parseArgs({
    allowPositionals: true, tokens: true, options: { minimum: { type: 'string' }, confirm: { type: 'boolean' } },
  })
  const integer = s => /^(0|[1-9][0-9]*)$/.test(s) && Number.isSafeInteger(Number(s))
  if (positionals.length !== 2 || !positionals.every(integer) ||
      tokens.filter(t => t.kind === 'option').length !== Object.keys(values).length) throw Error('INVALID_FORMAT')
  const [quantity, budgetKrw] = positionals.map(Number)
  const minimumQuantity = values.minimum === undefined ? undefined : Number(values.minimum)
  if (minimumQuantity !== undefined && (!integer(values.minimum) || !validMinimum(minimumQuantity, quantity)))
    throw Error('INVALID_MINIMUM')
  return { input: { quantity, budgetKrw }, minimumQuantity, confirm: values.confirm === true }
}

if (import.meta.main ?? (process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename)) {
  let args
  try {
    args = options()
  } catch (error) {
    console.error(error.code ?? error.message, '· node quote.mjs quantity budgetKrw [--minimum quantity] [--confirm]')
    process.exit(2)
  }
  const { withTool } = await import('./tools.mjs')
  const report = await withTool(import.meta.dirname, 'quote', 'mcp', async tool =>
    quote(await quoteTool(tool), args.input, args))
  console.log(JSON.stringify(report))
  if (!['review', 'confirmed'].includes(report.decision)) process.exitCode = 1
}
