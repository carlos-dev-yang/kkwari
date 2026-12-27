# Use one workflow from a screen

[한국어](flows.ko.md) · [Install and build](README.md) · [Connect authenticated workflows](../../packages/kkwari/HOST.md)

`kkwari build` generates `app.flows` and its types from your contracts. Each module has one `Reader`. Open the app once per document and pass the same Reader to React, Vue or a plain DOM screen. They share the controller and Worker.

## Invoke the action the user saw

This example uses the counter from `new meter`. The click handler captures the function from the displayed frame. If another screen has already consumed that action, the saved function rejects with `STALE_VIEW`.

```js
export function mountCounter(app, output, button) {
  const screen = app.flows.meter.attach()
  screen.watch((view) => {
    output.textContent = view?.row?.meterCount?.toString() ?? ''
    const add = view?.actions.add
    button.disabled = !add
    button.onclick = add ? () => add({ amount: 1 }).catch(error => {
      if (error.code !== 'STALE_VIEW') console.error(error)
    }) : null
  })
  return screen.detach
}
```

Call the returned function to detach just this screen. `detach()` clears its current and initial reads before notifying subscribers with `undefined`. Captured actions reject with `STALE_VIEW`. Already admitted writes and other screens keep running. Use a new `attach()` for the next mount.

The shared `app.flows.meter` lives as long as the app. **Unsubscribing from that shared Reader alone does not expire a captured action.** For replaceable screens, take every callable action from the attached Reader. React and Vue can use that same Reader as their store.

On reattachment the first `watch` call gets the latest data and allowed actions together. After closure or revocation both the current and the initial snapshot of each Reader are `undefined`. Clear any drafts the UI holds.

| What the screen needs | How to read it |
| --- | --- |
| First row or all rows | `view.row` is `view.rows[0]`, possibly `undefined`. Both paths use the controller's immutable rows. |
| Available actions | A function like `view.actions.add` exists only while the action is offered. When `busy` is true there are no actions. The function has the full command name in `.action` and `local`, `read` or `write` in `.access`. |
| Progress and errors | Display `view.busy`, `view.revision` and the optional `view.code`. The engine decides what the user can do next. |
| Check a write | When exactly one currently offered read is a declared `recover` action that takes no required input, `view.recovery` is that same function. Its name need not contain `status`. |
| Read again | `view.refresh` points to the host's configured `refresh` action while offered. Without a dedicated refresh, an `open` read that takes no required input can serve this purpose. Use `actions` for a read that requires user input. |

Pass the declared input object or `FormData`. Omit the argument if no field is required. Rust validates the input. Each call returns a `Promise<Receipt>` for that submission. Handle rejected calls with `catch` and check `receipt.code` for workflow errors. Repeating the same in-flight action with identical input rejects with `BUSY`. Changing the input rejects with `STALE_VIEW`.

## Handle a lost reply without losing a draft

In this example the publish button uses `view.actions.publish`. A separate button lets the user invoke `view.recovery` when offered. Create one `AbortController` on mount and call `abort()` on unmount. Increment `draft.version` whenever the user edits the draft.

```js
export async function publishDraft(app, publish, draft, signal) {
  if (signal.aborted) return
  const { version, body, sku } = draft
  const receipt = await publish({ body, sku })
  if (await app.confirmed(receipt, signal) && !signal.aborted && draft.version === version) {
    draft.clear()
  }
}
```

- A successful submission is confirmed immediately. If both the write reply and the engine's follow-up read are lost, the original receipt may retain an error code. When that receipt offers the write's declared recovery read, `app.confirmed` waits for a matching successful check. Another screen can perform the check with `view.recovery()` or `controller.send`.
- `app.confirmed` issues no requests. Its promise can stay pending until someone performs the check. Aborting the screen's signal or closing the app before confirmation gives `false`. Aborting only ends that screen's wait. An already dispatched write may still succeed. Never use `false` alone to conclude that nothing was saved or to replay a write.
- A success in another module, a changed row, a restored connection or a copied receipt cannot confirm the original submission. Render current data from the Reader. To see whether the receipt still describes the latest frame, use `app.controller.isCurrent(receipt)`. The workflow and backend identify and validate the saved result.

## Types and names

The generated `index.d.mts` exports `Flow<'meter'>`, `Flows`, `Rows`, `Inputs` and `Receipt`. The generated types exclude fields and actions outside the contract and host grant ceiling. Role-dependent columns and all actions are optional. Use `watchLatest` for asynchronous preparation. Keep `watch` callbacks synchronous.

If the `depot` module owns `inventory.fetch`, use `view.actions.fetch` on `app.flows.depot`. Use a full name like `view.actions['inventory.fetch']` for colliding suffixes in one module or a suffix of `then`, `toJSON`, `toString` or `valueOf`. Names are assigned before filtering by grant. The action map has no prototype.

A change in another module preserves the view's identity. When new rows arrive with the same underlying offers, the functions retain their identity too. The existing `controller.getSnapshot()` and `send` API remains available.

[Regression tests](../../packages/kkwari/test/flows.test.mjs) · [Installed declarations](../../packages/kkwari/test/flows.mts) · [Browser and Rust inputs](../../packages/kkwari/test/flows-browser.mjs)
