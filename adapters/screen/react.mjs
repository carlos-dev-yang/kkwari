import { createElement, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { useKkwari } from '../react.mjs'

// The common frame refers to this React commit. Do not read a second,
// possibly newer, snapshot during commit or while rendering concurrently.
export function reactScreen(Component) {
  return function mount({ main, controller, send = controller.send, present = () => {} }) {
    function Screen() {
      const view = useKkwari(controller)
      useLayoutEffect(() => {
        present(view)
      }, [view])
      return createElement(Component, { view, send })
    }
    const root = createRoot(main)
    root.render(createElement(Screen))
    return () => root.unmount()
  }
}
