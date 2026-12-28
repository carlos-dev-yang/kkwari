import { startKkwari } from './kkwari/index.mjs'
import { matchesReview } from './approval.mjs'

const app = await startKkwari()
const quantity = document.querySelector('input')
const status = document.querySelector('[role=status]')
const panels = new Map()
let intent

function button(id, run) {
  const element = document.getElementById(id)
  element.disabled = !run
  element.onclick = run || null
}

function refresh() {
  for (const [screen, bind] of panels) {
    const view = screen.getSnapshot()
    const review = view?.actions.review
    const confirm = view?.actions.confirm
    const current = intent
    const ready = confirm && current?.quantity === quantity.value &&
      matchesReview(current.quantity, current.receipt, view)
    bind({ review, confirm: ready && (() => approve(current, confirm)) })
  }
}

quantity.oninput = () => {
  intent = undefined
  status.textContent = 'Review the new quantity before confirming.'
  refresh()
}

async function reviewSeats(review) {
  const request = { quantity: quantity.value }
  intent = request
  refresh()
  // Submit the original decimal text. A JS number could already be rounded.
  const input = new FormData()
  input.set('quantity', request.quantity)
  try {
    request.receipt = await review(input)
    if (intent !== request) return
    if (request.receipt.code) {
      intent = undefined
      const row = request.receipt.rows[0]
      status.textContent = 'seats.review rejected · ' + (row?.reason
        ? row.reason + ' · requested=' + row.requested + ' · capacity=' + row.capacity
        : request.receipt.code)
    } else status.textContent = 'seats.review accepted'
  } catch (error) {
    if (intent === request) {
      intent = undefined
      status.textContent = 'seats.review rejected · ' + error.code + '. Review again to confirm.'
    }
  }
  refresh()
}

async function approve(request, confirm) {
  // A malformed input can leave both the old row and its revision unchanged.
  if (request !== intent || request.quantity !== quantity.value ||
      !matchesReview(request.quantity, request.receipt, app.flows.seats.getSnapshot())) {
    status.textContent = 'seats.confirm rejected · STALE_VIEW'
    return
  }
  try {
    await confirm()
    status.textContent = 'seats.confirm accepted'
  } catch (error) {
    status.textContent = 'seats.confirm rejected · ' + error.code
  }
}

function request({ review, confirm }) {
  quantity.disabled = !review
  button('review', review && (() => reviewSeats(review)))
  button('hold', confirm && (() => {
    // Keep the exact function this panel received, even after it closes.
    status.textContent = 'Approval held for ' + quantity.value + ' seats.'
    button('deliver', () => {
      button('deliver', null)
      return confirm()
    })
  }))
}

function desk({ confirm }) {
  button('confirm', confirm)
}

function panel(section, bind) {
  const toggle = section.querySelector('button')
  const label = section.querySelector('h2').textContent
  const body = section.querySelector('div')
  const output = section.querySelector('output')
  function open() {
    const screen = app.flows.seats.attach()
    panels.set(screen, bind)
    screen.watch(view => {
      const row = view?.row
      output.value = row?.seatCount !== undefined
        ? row.seatCount + (row.confirmed ? ' confirmed' : ' under review')
        : 'No request'
      refresh()
    })
    body.hidden = false
    toggle.textContent = 'Close'
    toggle.ariaLabel = 'Close ' + label
    toggle.onclick = () => {
      panels.delete(screen)
      screen.detach()
      bind({})
      output.value = ''
      body.hidden = true
      toggle.textContent = 'Reopen'
      toggle.ariaLabel = 'Reopen ' + label
      toggle.onclick = open
    }
  }
  toggle.disabled = false
  open()
}

const [left, right] = document.querySelectorAll('section')
panel(left, request)
panel(right, desk)
