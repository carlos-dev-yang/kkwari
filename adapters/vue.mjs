import { onMounted, onScopeDispose, shallowReadonly, shallowRef } from 'vue'

// Never deep-proxy the engine's frozen object: dispatch checks its identity.
export function useKkwari(store) {
  const view = shallowRef(store.getSnapshot())
  let unsubscribe
  onMounted(() => {
    if (store.watch) {
      unsubscribe = store.watch((next) => {
        view.value = next
      })
      return
    }
    // Static public documents also implement the external-store pair.
    const refresh = () => {
      view.value = store.getSnapshot()
    }
    unsubscribe = store.subscribe(refresh)
    refresh()
  })
  onScopeDispose(() => unsubscribe?.())
  return shallowReadonly(view)
}
export { useKkwari as useRelay }
