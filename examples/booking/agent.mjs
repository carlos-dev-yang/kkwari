// A deterministic MCP client. Run from the installed app alongside tools.mjs.
import { realpathSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { matchesReview } from './approval.mjs'
import { withTool } from './tools.mjs'

const offers = (view, action) => view.actions?.some(a => a.action === action)

// The client checks consent. A direct MCP caller can start its own new review.
// The schema describes valid inputs. Only the refusal identifies the room's limit.
function alternative(requested, receipt, current) {
  if (!isDeepStrictEqual(receipt, current) || current.busy || current.error ||
      current.code !== 'UNAVAILABLE' || current.rows?.length !== 1 || current.actions?.length !== 1) return
  const [row] = current.rows
  const [review] = current.actions
  if (row.reason !== 'CAPACITY_EXCEEDED' || row.requested !== requested || row.confirmed !== false ||
      row.retryable !== false || review.action !== 'seats.review') return
  const field = review.inputSchema?.properties?.quantity
  const limit = row.capacity
  if (Number.isSafeInteger(limit) && limit < requested && field?.type === 'integer' &&
      field.minimum <= limit && limit <= field.maximum) return limit
}

export async function reserve({ get, send }, quantities, { confirm, allowCapacity }) {
  const steps = []
  let view = await get()
  function show(step, requested, error) {
    const actions = (view.actions ?? []).map(a => a.action)
      .filter(action => action !== 'seats.confirm' || step === 'review')
    steps.push({ step, requested, row: view.rows?.[0] ?? null, actions, error })
    return steps
  }

  async function review(quantity) {
    if (!offers(view, 'seats.review')) return { error: { code: 'NOT_ALLOWED' } }
    const previous = view.revision
    const receipt = await send(view, 'seats.review', { quantity })
    view = await get()
    if (!receipt.error && (!receipt.revision || receipt.revision === previous))
      return { error: { code: 'STALE_VIEW' } }
    return receipt
  }

  show('start')
  let quantity
  for (quantity of quantities) {
    let receipt = await review(quantity)
    if (allowCapacity === true && quantities.length === 1) {
      const limit = alternative(quantity, receipt, view)
      if (limit !== undefined) {
        show('alternative', quantity)
        quantity = limit
        receipt = await review(quantity) // One new request, never a retry loop.
      }
    }
    if (!matchesReview(quantity, receipt, view) || !isDeepStrictEqual(receipt, view) ||
        !offers(view, 'seats.confirm')) {
      return show('stopped', quantity, receipt.error?.code ?? receipt.code ?? 'Review changed')
    }
    show('review', quantity)
  }
  if (confirm !== true || !quantities.length) return steps
  const result = await send(view, 'seats.confirm')
  view = await get()
  if (result.error || result.code || !isDeepStrictEqual(result, view) ||
      view.rows[0]?.confirmed !== true || view.rows[0].seatCount !== quantity) {
    return show('stopped', quantity, result.error?.code ?? result.code ?? 'Review changed')
  }
  return show('confirm')
}

if (import.meta.main ?? (process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename)) {
  const args = process.argv.slice(2)
  const confirm = args[0] === '--confirm'
  if (confirm) args.shift()
  const allowCapacity = args[0] === '--allow-capacity'
  if (allowCapacity) args.shift()
  if (!args.length || (allowCapacity && args.length !== 1) ||
      args.some(arg => !/^(0|[1-9][0-9]*)$/.test(arg) || !Number.isSafeInteger(Number(arg)))) {
    console.error('Usage: node agent.mjs [--confirm] (quantity [new-quantity ...] | --allow-capacity quantity)')
    process.exit(1)
  }
  const steps = await withTool(import.meta.dirname, 'seats', 'mcp', session =>
    reserve(session, args.map(Number), { confirm, allowCapacity }))
  for (const step of steps) console.log(JSON.stringify(step))
  if (steps.at(-1).step === 'stopped') process.exitCode = 1
}
