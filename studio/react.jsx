import { createRoot, hydrateRoot } from 'react-dom/client'
import { StrictMode } from 'react'
import { ReactQuote } from './ReactQuote.jsx'

export function mount(el, props, hydrate) {
  const ui = (
    <StrictMode>
      <ReactQuote {...props} />
    </StrictMode>
  )
  const root = hydrate ? hydrateRoot(el, ui) : createRoot(el)
  if (!hydrate) root.render(ui)
  return () => root.unmount()
}
