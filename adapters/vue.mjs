import { onMounted, onScopeDispose, shallowReadonly, shallowRef } from 'vue'

// Never deep-proxy the engine's frozen object: dispatch checks its identity.
export function useKkwari(store) {
  const view = shallowRef(store.getSnapshot())
  let unsubscribe
  onMounted(() => {
    unsubscribe = store.watch((next) => {
      view.value = next
    })
  })
  onScopeDispose(() => unsubscribe?.())
  return shallowReadonly(view)
}
