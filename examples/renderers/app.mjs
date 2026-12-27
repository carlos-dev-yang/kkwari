import { mount } from './views.mjs'

const at = (id) => document.getElementById(id)
const toggle = at('toggle')
const clear = at('clear')
const once = at('once')
const notice = at('notice')
const hint = 'Each button updates all three views.'

function closed() {
  notice.textContent = 'The counter closed. Reload to start again.'
  toggle.disabled = once.disabled = true
}

function mountViews(reader, send) {
  const unmount = mount(reader, send)
  const stop = reader.watch((view) => {
    const action = view?.actions.clear
    clear.disabled = !action
    clear.onclick = action ? () => send(action, {}) : null
    if (!view) closed()
  })
  return {
    unmount() {
      stop()
      unmount()
      clear.disabled = true
      clear.onclick = null
    },
  }
}

// This button has its own screen lifetime and no subscription.
function mountButton(reader, send) {
  function bind() {
    const add = reader.getSnapshot()?.actions.add
    once.disabled = !add
    once.onclick = add ? submit : null
    async function submit() {
      if (reader.getSnapshot()) toggle.disabled = once.disabled = true
      const code = await send(add, { amount: 1 })
      if (reader.getSnapshot()) toggle.disabled = false
      return code
    }
  }
  bind()
  return {
    refresh: bind,
    unmount() {
      once.disabled = true
      once.onclick = null
    },
  }
}

async function start() {
  const { startKkwari } = await import('./kkwari/index.mjs')
  const app = await startKkwari()
  const flow = app.flows.meter
  if (!flow) {
    await app.close()
    throw Error('Build the meter example first.')
  }

  let current
  function show(views) {
    const reader = flow.attach()
    if (!reader.getSnapshot()) return closed()

    async function send(action, input) {
      try {
        await action(input)
        if (reader.getSnapshot())
          notice.textContent = views ? hint : 'Added. Reattach to see the current count.'
      } catch (error) {
        if (reader.getSnapshot()) notice.textContent = 'Could not apply the command. ' + error.code
        return error.code
      } finally {
        // This submission may have started on a screen that has since
        // detached. The current button has no subscription to update it.
        current.refresh?.()
      }
    }

    current = views ? mountViews(reader, send) : mountButton(reader, send)
    toggle.onclick = () => {
      if (!reader.getSnapshot()) return
      current.unmount()
      reader.detach()
      show(!views)
    }
    at('views').hidden = clear.hidden = !views
    at('empty').hidden = once.hidden = views
    at('message').textContent = 'All three views are detached.'
    notice.textContent = views ? hint : 'The same counter is still running.'
    toggle.textContent = views ? 'Detach views' : 'Reattach views'
    toggle.disabled = false
  }

  show(true)
  return app
}

export const ready = start().catch((error) => {
  at('message').textContent = 'Could not open the counter.'
  notice.textContent = error.code ?? 'Check the meter build and serve the complete dist directory.'
})
