// These adapters receive the same Reader. No component owns the Worker.
import { createElement as r } from 'react'
import { createRoot } from 'react-dom/client'
import { createApp, h } from 'vue'
import { useKkwari as useReact } from 'kkwari/react'
import { useKkwari as useVue } from 'kkwari/vue'

function display(view, send) {
  const action = view?.actions.add
  const count = view?.row?.meterCount
  const text = String(count ?? '—')
  return {
    text,
    digits: count === undefined ? 0 : text.length,
    disabled: !action,
    onClick: action ? () => send(action, { amount: 1 }) : null,
  }
}

function controls(element, name, state) {
  const { text, digits, ...props } = state
  return [
    element(
      'output',
      {
        key: 'count',
        'aria-label': name + ' count',
        'aria-live': name === 'React' ? 'polite' : 'off',
        'data-digits': digits,
      },
      text,
    ),
    element('button', { key: 'add', 'aria-label': 'Add one with ' + name, ...props }, 'Add one'),
  ]
}

function ReactView({ reader, send }) {
  return controls(r, 'React', display(useReact(reader), send))
}

export function mount(reader, send) {
  const react = createRoot(document.querySelector('#react'))
  react.render(r(ReactView, { reader, send }))

  const vue = createApp({
    setup() {
      const view = useVue(reader)
      return () => controls(h, 'Vue', display(view.value, send))
    },
  })
  vue.mount('#vue')

  const dom = document.querySelector('#dom')
  const count = document.createElement('output')
  count.setAttribute('aria-label', 'DOM count')
  count.setAttribute('aria-live', 'off')
  const button = document.createElement('button')
  button.setAttribute('aria-label', 'Add one with DOM')
  button.textContent = 'Add one'
  dom.append(count, button)
  const stop = reader.watch((view) => {
    const state = display(view, send)
    count.value = state.text
    count.dataset.digits = state.digits
    button.disabled = state.disabled
    button.onclick = state.onClick
  })
  return () => {
    react.unmount()
    vue.unmount()
    stop()
    button.onclick = null
    dom.replaceChildren()
  }
}
