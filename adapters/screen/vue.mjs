import { createApp, onMounted, onUpdated } from 'vue'
import { useKkwari } from '../vue.mjs'

// Keep the exact input of the render that produced the mounted subtree.
// Vue may batch notifications or rerender on local presentation changes.
export function vueScreen(setup) {
  return function mount({ main, controller, send = controller.send, present = () => {} }) {
    const app = createApp({
      setup() {
        const view = useKkwari(controller)
        const render = setup(send)
        let rendered
        const commit = () => present(rendered)
        onMounted(commit)
        onUpdated(commit)
        return () => {
          rendered = view.value
          return render(rendered)
        }
      },
    })
    app.mount(main)
    return () => app.unmount()
  }
}
