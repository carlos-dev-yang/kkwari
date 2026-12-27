// Binding captures the immutable render that produced the control. It can
// also be used by a native app, a keyboard shortcut, or a headless test.
export function bind(session, action, input = {}, shown = session.read()) {
  return {
    enabled: shown.actions.includes(action),
    run: () => session.dispatch(action, input, shown),
  }
}
