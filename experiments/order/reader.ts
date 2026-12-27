import type { view } from './rules.ts'

type Frame = ReturnType<typeof view>
export function reader() {
  const listeners = new Set<() => void>()
  let frame: Frame
  return {
    getSnapshot: () => frame,
    subscribe(notify: () => void) {
      listeners.add(notify)
      return () => { listeners.delete(notify) }
    },
    publish(next: Frame) {
      frame = next
      for (const notify of listeners) notify()
    },
  }
}
