// A deterministic MCP client. The caller must explicitly request confirmation.
import { withSeats } from './mcp.mjs'
import { matchesReview } from './approval.mjs'

const args = process.argv.slice(2)
const confirm = args[0] === '--confirm'
if (confirm) args.shift()
if (!args.length || args.some(arg => !/^(0|[1-9][0-9]*)$/.test(arg) || !Number.isSafeInteger(Number(arg)))) {
  console.error('Usage: node agent.mjs [--confirm] quantity [new-quantity ...]')
  process.exit(1)
}

function show(step, view, requested, error) {
  // Summarize only the choices that still apply to this request.
  const actions = view.actions.map(a => a.action)
    .filter(action => action !== 'seats.confirm' || step === 'review')
  console.log(JSON.stringify({ step, requested, row: view.rows[0] ?? null, actions, error }))
  if (error) process.exitCode = 1
}

await withSeats(async ({ get, send }) => {
  let view = await get()
  show('start', view)
  for (const quantity of args.map(Number)) {
    if (!view.actions.some(a => a.action === 'seats.review')) throw Error('Review unavailable')
    const receipt = await send(view, 'seats.review', { quantity })
    // Reading again can recover the previous quantity, never a new approval.
    view = await get()
    if (!matchesReview(quantity, receipt, view)) {
      return show('stopped', view, quantity, receipt.error?.code ?? receipt.code ?? 'Review changed')
    }
    show('review', view, quantity)
  }
  if (!confirm) return
  if (!view.actions.some(a => a.action === 'seats.confirm')) throw Error('Confirmation unavailable')
  const result = await send(view, 'seats.confirm')
  if (result.error) return show('stopped', await get(), Number(args.at(-1)), result.error.code)
  show('confirm', result)
})
