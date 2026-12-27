// A read-only external store over an existing session or workspace handle.
// The owner controls its lifetime. Renderers can subscribe, never close it.
export function externalStore(session) {
  const initial = session.read()
  return Object.freeze({
    getSnapshot: () => session.read(),
    getServerSnapshot: () => initial,
    subscribe(notify) {
      // watch invokes its callback with the initial value synchronously.
      // Both framework adapters read immediately after attaching.
      let primed = false
      return session.watch(() => {
        if (primed) notify()
        primed = true
      })
    },
    dispatch: (action, input, shown) => session.dispatch(action, input, shown),
    dispatchForm: (action, entries, shown) => session.dispatchForm(action, entries, shown),
  })
}
