const byId = id => document.getElementById(id)
const sheet = byId('sheet')
const meter = byId('meter')
const material = byId('material')
let app, stopMeter, stopStock

function watchScreen(reader, draw) {
  const stop = reader.watch(view => view ? draw(view) : end())
  return () => {
    // A deliberate detach also clears the reader. Stop watching for session loss first.
    stop()
    reader.detach()
  }
}

// A button calls the exact action that made it available. Only watch renders data.
function bind(id, action, busy, input, note) {
  const button = byId(id)
  // Native disabled would drop keyboard focus during the round trip.
  const waiting = !action && busy && document.activeElement === button
  button.disabled = !action && !waiting
  if (waiting) button.setAttribute('aria-disabled', 'true')
  else button.removeAttribute('aria-disabled')
  button.onclick = action ? submit : waiting ? event => event.preventDefault() : null
  return Boolean(action)
  async function submit(event) {
    event.preventDefault()
    note.textContent = ''
    try {
      await action(input())
    } catch (error) {
      if (note.isConnected) {
        const hint = error.code === 'INVALID_FORMAT' ? 'Enter a whole number' : 'Request declined'
        note.textContent = hint + ' · ' + error.code
      }
      return error.code
    }
  }
}

// Remove values and old handlers even from nodes retained by a previous view.
function clear(root) {
  for (const control of root.querySelectorAll('button, input, select')) {
    control.disabled = true
    control.onclick = null
    control.onchange = null
    if (control.matches('input, select')) control.value = ''
  }
  for (const item of root.querySelectorAll('output, [role=status], #item, #available, #unit, #stock-note')) {
    item.textContent = ''
    delete item.dataset.digits
  }
  root.replaceChildren()
}

function show(name, initial) {
  if (!sheet.isConnected || byId(name).getAttribute('aria-pressed') === 'true') return
  stopMeter?.()
  clear(meter)
  meter.append(byId(name + '-view').content.cloneNode(true))
  for (const id of ['counter', 'slip']) byId(id).setAttribute('aria-pressed', String(id === name))

  const note = byId('meter-note')
  const form = byId('amount')?.form
  stopMeter = watchScreen(initial ?? app.flows.meter.attach(), frame => {
    const count = frame.row?.meterCount
    byId('total').textContent = count ?? '—'
    byId('total').dataset.digits = String(count ?? '').length
    note.textContent = frame.code ?? ''
    if (name === 'counter') {
      byId('unit').textContent = count === 1 ? 'sheet' : 'sheets'
      // Preserve the entered digits. Rust decodes and validates the form.
      bind('add', frame.actions.add, frame.busy, () => new FormData(form), note)
      bind('clear', frame.actions.clear, frame.busy, () => ({}), note)
    } else {
      bind('one', frame.actions.add, frame.busy, () => ({ amount: 1 }), note)
    }
  })
}

function stockResult({ busy, code, row: result } = {}) {
  const row = busy ? undefined : result
  byId('item').textContent = row?.itemId ?? ''
  byId('available').textContent = row ? row.available + ' available' : ''
  byId('stock-note').textContent = busy ? 'Checking stock…' : code ? 'Check failed · ' + code : ''
  byId('check').textContent = code && !busy ? 'Retry' : 'Check stock'
}

function drawStock(frame) {
  stockResult(frame)
  material.disabled = !bind('check', frame.actions.read, frame.busy,
    () => ({ itemId: material.value }), byId('stock-note'))
}

function end(message = 'Session ended. Reload to start a new demo.') {
  if (!sheet.isConnected) return
  stopMeter?.()
  stopStock?.()
  clear(sheet)
  const alert = document.createElement('p')
  alert.setAttribute('role', 'alert')
  alert.textContent = message
  document.querySelector('main').replaceChildren(alert)
}

const featureHint = 'Print bench needs meter.add and stock.read at startup. ' +
  'Check the feature names and the --api flag. Rebuild and restart the server.'

async function start() {
  // A missing SDK dependency must reach the same error handler as a failed Worker.
  const { startKkwari } = await import('./dist/kkwari/index.mjs')
  app = await startKkwari({ endpoint: '/api/effect', lang: 'en' })
  // Only this demo's opening screen needs both starter actions. Later frames may disable either.
  const counter = app.flows.meter?.attach()
  const stock = app.flows.stock?.attach()
  if (!counter?.getSnapshot()?.actions.add || !stock?.getSnapshot()?.actions.read) {
    counter?.detach()
    stock?.detach()
    app.close()
    return end(featureHint)
  }
  byId('counter').onclick = () => show('counter')
  byId('slip').onclick = () => show('slip')
  material.onchange = () => stockResult()
  show('counter', counter)
  stopStock = watchScreen(stock, drawStock)
  if (!sheet.isConnected) return
  byId('opening').remove()
  sheet.hidden = false
  byId('hint').hidden = false
}

// The SDK owns page navigation. Explicit close permanently ends this app.
start().catch(error => {
  // A local-only build rejects this demo's stock endpoint before opening a Worker.
  if (!app && error?.code === 'INVALID_INPUT' && error.path === '$.endpoint') return end(featureHint)
  app?.close()
  end('Could not start Print bench. Check that dist/kkwari/ contains the full build and restart the server.')
})
