import { useSyncExternalStore } from 'react'

// Stable functions, stable references. Hydration uses the server's first view.
export function useKkwari(store) {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot)
}
export { useKkwari as useRelay }
