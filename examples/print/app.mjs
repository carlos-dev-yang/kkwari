import { startKkwari } from './kkwari/index.mjs'

const app = await startKkwari()
const screen = app.flows.quote.attach()
const form = document.querySelector('form')
const inputs = form.querySelectorAll('input')
const review = document.querySelector('#review')
const confirm = document.querySelector('#confirm')
const status = document.querySelector('#status')
const path = document.querySelector('#path')
let latest
let pending = false

// Editing and restoring a value must not restore a suggestion or an approval.
function currentReview(view, request) {
  const receipt = request?.receipt
  if (pending || !receipt || request !== latest || receipt.revision !== view?.revision ||
      receipt.code !== view.code) return false
  return [receipt.rows[0], view.row].every(row => row?.confirmed === false &&
    [...inputs].every(input => String(row[input.name]) === input.value))
}

function render(view) {
  const request = latest
  const current = currentReview(view, request)
  const row = view?.row
  // Keep the last estimate visible when an edit fails input validation.
  document.querySelector('#refusal').hidden = !current || !row?.reason
  document.querySelector('#alternative').hidden = !current || !row?.maxAffordableQuantity ||
    row.alternativeTotalKrw === undefined || row.alternativeShippingKrw === undefined
  for (const output of document.querySelectorAll('output')) {
    output.value = output.closest('[hidden]') ? '' : row?.[output.id] ?? ''
  }
  review.disabled = pending || !view?.actions.review
  for (const input of inputs) input.disabled = review.disabled
  confirm.disabled = !current || view.code || !view.actions.confirm
  confirm.onclick = confirm.disabled ? null : () => {
    if (currentReview(screen.getSnapshot(), request)) submit(view.actions.confirm)
  }
}

function clearReview() {
  latest = undefined
  status.textContent = ''
  path.textContent = ''
  for (const input of inputs) input.removeAttribute('aria-invalid')
  render(screen.getSnapshot())
}

async function submit(action, input) {
  pending = true
  clearReview()
  const request = {}
  latest = request
  try {
    const receipt = await action(input)
    if (request !== latest) return
    if (input) request.receipt = receipt
    status.textContent = receipt.code ?? (receipt.rows[0].confirmed ? 'CONFIRMED' : 'REVIEWED')
  } catch (error) {
    if (request !== latest) return
    status.textContent = error.code
    path.textContent = error.path ?? ''
    for (const input of inputs) {
      if (error.path === '$.input.' + input.name) input.setAttribute('aria-invalid', 'true')
    }
  } finally {
    pending = false
    render(screen.getSnapshot())
  }
}

form.oninput = clearReview
form.onsubmit = event => {
  event.preventDefault()
  const action = screen.getSnapshot()?.actions.review
  if (!pending && action) submit(action, new FormData(form))
}
screen.watch(render)
