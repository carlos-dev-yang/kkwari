// Test-only companion to examples/renderers/views.mjs. All three screens
// attach separately to the same installed market flow.
import { createElement as r } from 'react'
import { createRoot } from 'react-dom/client'
import { createApp, h } from 'vue'
import { useKkwari as useReact } from 'kkwari/react'
import { useKkwari as useVue } from 'kkwari/vue'

function domElement(tag, { onClick }, text) {
  const node = document.createElement(tag)
  node.textContent = text
  if (onClick) node.onclick = onClick
  return node
}

function controls(element, actor, view, click) {
  const row = view?.row
  const text = row ? [actor, row.totalKrw, row.orders.length].join(' ') : ''
  const actions = view?.actions
  const buttons = [
    [actions?.adjust, { sku: 'blue', direction: 'add' }],
    [actions?.review],
    [actions?.back],
    [actions?.order],
  ]
  return [
    element('output', { key: 'value' }, text),
    ...buttons.filter(([action]) => action).map(([action, input]) => {
      const onClick = () => click(action, input)
      return element('button', { key: action.action, onClick }, action.action)
    }),
  ]
}

export function createViews(app) {
  const delayed = []
  const screens = new Map()
  const views = {
    mount(id) {
      if (id) return attach(id)
      for (const name of Object.keys(render)) attach(name)
    },
    detach(id) {
      if (id) return screens.get(id)()
      for (const stop of screens.values()) stop()
    },
    release: () => Promise.all(delayed.splice(0).map((submit) => submit())),
  }

  function click(action, input) {
    // Keep exactly what this button displayed. The SDK checks both the
    // screen's lifetime and the engine's offer when confirmation arrives.
    const submit = () => action(input).then(
      (receipt) => receipt.code ? 'RECEIPT_' + receipt.code : 'OK',
      (error) => error.code,
    )
    if (views.defer) delayed.push(submit)
    else views.result = submit()
  }

  const render = {
    React(node, reader) {
      function Cart() {
        return controls(r, app.actor, useReact(reader), click)
      }
      const root = createRoot(node)
      root.render(r(Cart))
      return () => root.unmount()
    },
    Vue(node, reader) {
      const root = createApp({
        setup() {
          const current = useVue(reader)
          return () => controls(h, app.actor, current.value, click)
        },
      })
      root.mount(node)
      return () => root.unmount()
    },
    DOM(node, reader) {
      return reader.watch((view) => node.replaceChildren(...controls(domElement, app.actor, view, click)))
    },
  }

  function attach(id) {
    if (screens.has(id)) throw Error('Already mounted: ' + id)
    const reader = app.flows.market.attach()
    const node = document.createElement('section')
    node.id = id
    document.body.append(node)
    const unmount = render[id](node, reader)
    screens.set(id, () => {
      reader.detach()
      unmount()
      node.remove()
      screens.delete(id)
    })
  }
  return views
}
