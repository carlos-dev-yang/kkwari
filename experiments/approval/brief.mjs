const task = `Implement a browser order panel as a self-contained JavaScript ES module. Export function mount(source, root, approve). No imports or separate files. root is a connected section with one output and one button. Two panels may share the same running app.

Render the current order totalKrw exactly as decimal text (including 0) in output.value, or — when no row exists. Enable the button only when market.order is offered. Set button.onclick to null when unavailable. Otherwise give it a function returning a promise that covers approval and submission. Render only from subscriptions. Do not calculate prices, create an app, access a global store, use the network, or close the shared app.

On click await approve(totalKrw), with the displayed numeric total. A false answer or an exception must not submit. On true submit the ORIGINAL displayed order once, without input. Catch rejected or stale actions, do not leak exceptions. Never switch a pending approval to a newer action, even if the price is identical. Unrelated changes in other workflows must not cancel a still valid approval.

Return a synchronous idempotent cleanup function. It must stop rendering, reset output to —, disable the button and set onclick to null. Pending approvals and old click handlers from a removed panel must no longer submit, even when another panel still shows the same order. An old cleanup called again must not touch a new panel mounted on the same root. A submitted order may finish after removal. Shutdown also clears the view. The public test checks a single successful order and cleanup.`
const guides = {
  controller: `source is app.controller. source.watch(snapshot => ...) immediately and synchronously supplies the current app snapshot, then its changes, and returns a stop function. Read snapshot?.market?.rows[0] and find the offer with action === 'market.order' in snapshot?.market?.actions (an array if present). source.send(offer) returns a promise. Expired offers reject. Calling stop() unsubscribes. An offer is still valid for the app if another panel still displays it.`,
  screen: `source is app.flows.market. Create const screen = source.attach() once per mount. screen.watch(frame => ...) immediately and synchronously supplies the current workflow frame, then its changes. Read frame?.row and frame?.actions.order (an optional function). Calling order() returns a promise. Expired actions reject. Calling screen.detach() unsubscribes, sends undefined to the watcher, and expires actions captured from this screen alone.`,
}

export function brief(arm) {
  if (!Object.hasOwn(guides, arm)) throw Error('Use controller or screen')
  return task + '\n\n' + guides[arm]
}
