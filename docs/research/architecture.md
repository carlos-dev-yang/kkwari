# A shared workflow contract for web UIs and automation

[한국어](architecture.ko.md) · [Install](../framework/README.md) · [Design record](README.md) · [Failure reports](failures.md)

A counter allows a reset after the first addition. Now a bot needs to reset the counter too. Which part of the app should decide when a reset is allowed?

In kkwari the counter workflow makes that decision. The browser uses the available actions to render controls. An [automation client](../framework/headless.md) asks the same workflow which values it can read, which actions it can take and what input each action needs. Moving the reset button into a menu leaves the bot's contract intact.

## Choosing an action without a screen

The [MCP counter test](../../packages/kkwari/test/headless-browser.mjs) uses the two tools available to a bot.

1. Read the current view with `view_get`. Initially the only entry in `actions` is `meter.add`.
2. Send the `revision` from that view, the action name and its input to `view_send`. Adding 3 returns a total of 3, a new `revision` and an updated list of actions that includes `meter.clear`.
3. Choose the next action from that reply. If an old revision [results in `STALE_VIEW`](../../packages/kkwari/test/headless.test.mjs), read the current view and reconsider whether the action still makes sense.

The browser, CLI and MCP each open an independent engine. To compare decisions, start the engines with the same state and permissions and give them the same inputs and external replies in the same order. The results, state transitions and outgoing requests should agree. Each `revision` belongs to the instance that issued it.

## Browser and local execution

The installed `kkwari run` and `kkwari mcp` commands run public, local workflows only. They cannot open a workflow that requires sign-in or an external API. In the browser, one app per document runs its Rust/Wasm engine inside a Worker. React, Vue and plain HTML views connect to the same controller.

```text
  React          Vue          HTML
    └─────────────┼────────────┘
          one app per document
        app.flows.market.attach()       fresh process per client
             │    ↑                     JSON lines  /  MCP
       action│    │current view                │
             ↓    │                            ↓
      controller and receipts           native public workflow
             │    ↑                     local commands only
  ┌──────────┴────┴─────────── Worker ┐
  │ Rust/Wasm workflows              │
  │ request → validate reply → state │
  │ browser I/O and stream ordering  │
  └──────────┬────┬──────────────────┘
             ↓    ↑   HTTP / WS / SSE
     application service and database
```

## A workflow that needs a server reply

In Print Club a buyer clicks **Order** once and loses the connection. On reconnecting, the order is missing from the recent list and the price has changed. Is it safe to submit again?

The server may already have saved the order. The browser's order workflow looks up the result using the key from the original request. The screen presents the available actions and collects input. The workflow handles the calculations, decides which request comes next and determines what to do if a reply goes missing.

1. The [market contract](../../examples/club/workflows/market/contract.json) declares the commands, inputs and fields available **during order review**. The [Rust workflow](../../examples/club/workflows/market/mod.rs) calculates shipping using the rates it received from the server. Two ₩28,000 prints qualify for free shipping, so the total is ₩56,000. Reviewing the order and returning to the cart both work without a new quote.
2. **When the buyer clicks**, the screen calls the function it received when it rendered the button. The [controller](../../runtime/controller.mjs) checks that the app and the action are still active. An old button cannot silently pick up a new action. To expire the function when the screen closes, use an [attached Reader](../framework/flows.md). Unsubscribing from a shared Reader can leave the function available.
3. The [Worker](../../packages/kkwari/sdk/worker.mjs) **sends the order**. Client code alone cannot protect a server endpoint, so the [server](../../examples/club/server/domain_market.go) verifies the buyer, cart version, amount and stock before it records the result.
4. **If the reply is lost**, the workflow looks up the result using the original request key. An [independent case](../../examples/club/workflows/market/cases/lost.json) checks the key and the sequence of requests. The screen can offer the recovery action when it becomes available. [Receipt tracking](../../adapters/recovery.mjs) connects the result to the original submission. The app continues processing an accepted order even if its screen closes. Closing the whole tab may leave the client without an answer.
5. **On the next render**, display the latest view. A receipt can be accurate for its request and already out of date for the screen. Clear a submitted draft only if nobody has edited it since submission. In [Print Club](../../examples/club/web/social.mjs), editing a sentence and restoring the original text while waiting for a reply still counts as a new draft.

## Responsibilities of the framework and the app

| Area | What kkwari handles | What the app handles |
| --- | --- | --- |
| [Build and schema](../../engine/compiler/schema.rs) | Checks types, commands, transitions, excluded fields and permitted columns. The installed build checks cases in native Rust and Wasm and verifies required view examples. | Write independent acceptance cases to check that the policy meets the requirements. A permissive example can miss an error. |
| [Generated TypeScript](../../packages/kkwari/types.mjs) | Checks workflow names, input shapes and read-only fields. Rust validates inputs again at runtime. | Choose controls, keyboard behavior, accessibility, units and translations. |
| [Screen lifetime](../../packages/kkwari/sdk/flows.mjs) | Detaching a screen stops updates and rejects its saved actions, even if the price is unchanged. Other screens and workflows keep running. | Call `detach()` when removing a screen. App code can still retain values, use the shared Reader or send its own requests. |
| [Server connection](../../packages/kkwari/HOST.md) | Checks declared routes, permissions and response formats. Handles live updates and follow-up reads. | Authenticate users, protect data, prevent duplicate writes and keep results available for recovery. |
| [Agent tools](../framework/headless.md) | Opens a fresh public workflow and accepts only local actions for the current revision. Rejects hosted workflows and external calls. | Choose which trusted app and commands to expose. Building a project executes local code. |

In the [voting example](../../examples/club/workflows/gallery/mod.rs), one function, `can_cast`, determines whether each artwork is eligible and checks submitted votes. The [screen](../../examples/club/web/gallery.mjs) attaches a vote action only to eligible works. A curator sees a different set of fields. The UI no longer needs its own copy of the voting rule.

A component can still display the wrong value. The counter’s [browser test](../../examples/renderers/test/browser.mjs) checks the controller and the actual DOM against independent expectations.

## Shared state and durable records

- **Screens in one document** share one app and one Worker. Workflows advance independently, so a slow server reply need not block another workflow's local calculation. The app keeps running after its last screen closes. Live connections can still consume resources with no subscribers.
- **A snapshot** describes what to display now. A slow subscriber might see 7 and then 10, missing 8 and 9. Use the receipt to check an individual submission. To replay every trade or notification, the server needs an ordered event log and a record of where to resume reading.
- **A new tab, CLI or MCP process** starts with fresh state. The [browser and native test](../../packages/kkwari/test/headless-browser.mjs) compares decisions across independent instances. Sessions stay with their own process. The server stores persistent data.
- **A public page** also needs a publication policy. The [Folio lab](../publication.ko.md) tests public queries and server-generated documents separately. The installed Worker does not turn private state into indexable HTML or guarantee search visibility.

## Precedents and trade-offs

[Elm](https://guide.elm-lang.org/architecture/) separates the model, updates driven by messages and the view. [Crux](https://docs.rs/crux_core/0.20.0/crux_core/trait.App.html) defines a Rust app in terms of a model, a view model, updates and effects. [React](https://react.dev/reference/react/useSyncExternalStore) provides an interface for subscribing to an external store. kkwari brings browser workflows, generated actions, checks on visible fields, screen lifetimes and independent replay into one tool. It has no dependency on Crux.

A static article or a simple toggle rarely justifies the cost of a Rust toolchain, a protocol and a separate browser build. A good starting point is a rule that already produces different answers on different screens. Write a case that exposes the difference. Keep the existing UI and move just that decision. Check both the engine result and the displayed value before deciding whether to move another rule.
