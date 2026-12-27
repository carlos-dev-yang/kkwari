import { startKkwari } from './kkwari/index.mjs'

const app = await startKkwari()
const quantity = document.querySelector('input')
const status = document.querySelector('[role=status]')

function button(id, run) {
  const element = document.getElementById(id)
  element.disabled = !run
  element.onclick = run || null
}

async function send(action, input = {}) {
  try {
    await action(input)
    status.textContent = action.action + ' accepted'
  } catch (error) {
    status.textContent = action.action + ' rejected · ' + error.code
  }
}

function request({ review, confirm }) {
  quantity.disabled = !review
  button('review', review && (() => send(review, { quantity: Number(quantity.value) })))
  button('hold', confirm && (() => {
    // Keep the exact function this panel received, even after it closes.
    status.textContent = 'Approval held. Close Request before delivering it.'
    button('deliver', () => {
      button('deliver', null)
      return send(confirm)
    })
  }))
}

function desk({ confirm }) {
  button('confirm', confirm && (() => send(confirm)))
}

function panel(section, bind) {
  const toggle = section.querySelector('button')
  const body = section.querySelector('div')
  const output = section.querySelector('output')
  function open() {
    const screen = app.flows.seats.attach()
    screen.watch(view => {
      const row = view?.row
      output.value = row
        ? row.seatCount + (row.confirmed ? ' confirmed' : ' under review')
        : 'No request'
      bind(view?.actions ?? {})
    })
    body.hidden = false
    toggle.textContent = 'Close'
    toggle.onclick = () => {
      screen.detach()
      bind({})
      output.value = ''
      body.hidden = true
      toggle.textContent = 'Reopen'
      toggle.onclick = open
    }
  }
  toggle.disabled = false
  open()
}

const [left, right] = document.querySelectorAll('section')
panel(left, request)
panel(right, desk)
