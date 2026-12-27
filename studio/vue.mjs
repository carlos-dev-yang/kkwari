import { createApp, createSSRApp } from 'vue'
import VueQuote from './VueQuote.vue'

export function mount(el, props, hydrate) {
  const app = (hydrate ? createSSRApp : createApp)(VueQuote, props)
  app.mount(el)
  return () => app.unmount()
}
