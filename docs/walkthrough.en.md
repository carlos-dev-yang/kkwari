# Developing with kkwari

[Start here](../README.md) · [한국어 실행 안내](walkthrough.ko.md) · [한국어 빠른 시작](../examples/quickstart/README.ko.md) · [Documentation](README.md) · [Examples](../examples/README.md)

Run commands at the root of the full development repository. A separate source review bundle has its own instructions. Use synthetic data and an environment without production credentials. The browser demo uses local accounts, one per port. There is no production login or payment service.

If you are moving from 0.1 to 0.2, use `./kkwari`, `startKkwari` and `KkwariError`. Replace the SDK, type declarations, Worker and Wasm files together. The demo still uses `.relay/client-data/` to keep existing carts. The [migration guide](kkwari/rename.ko.md) and [overview of the UI and engine](kkwari/README.md) are in Korean.

## Trace a decision without a UI

Use Node.js 24+, current stable Rust with Cargo and a native linker on macOS or Linux. The first build may download Rust dependencies. These examples need no npm packages or API keys.

```sh
node examples/quickstart/verify.mjs
./kkwari context vote --case lost
./kkwari check vote --case denied --brief
./kkwari local vote replay lost --json
```

The five `PASS` lines cover the [local print quote](../engine/features/edition/), three voting scenarios and [an MCP process](../examples/quickstart/mcp.mjs). Resubmitting a stale quote action must leave the quote intact.

Inspect the [permission case](../engine/features/vote/cases/denied.json). The user can select a candidate. Submission fails with `NOT_ALLOWED`. No submission or status request reaches the service, and no vote is stored.

In the [built-in lost reply case](../engine/features/vote/cases/lost.json), look for `voteUnknown` followed by `voteRecorded`. One submit, one automatic status check and one explicit check refer to the same vote. The [fixture](../engine/features/vote/fixture.mjs) records a single vote. The [quickstart case](../examples/quickstart/cases/receipt.json) tries a duplicate submit after the automatic lookup, so it has just one status check.

## Change a rule in a temporary copy

```sh
node examples/quickstart/practice.mjs
```

A 14-page booklet needs four sheets and has two blank pages. The [exercise](../examples/quickstart/README.md#change-a-rule) changes the limit from 48 pages to 40. `EXPECTED FAILURE` at `$.steps[1].reject` identifies the old rule accepting 41 pages. The last `PASS` confirms the new rule accepts 40 pages, rejects 41 and keeps the previous plan. The exercise removes its temporary files.

## Add a workflow

Choose a fresh name in a disposable copy. The generator writes a new directory under `engine/features/`.

```sh
./kkwari new stock --api
./kkwari context stock --case read
./kkwari check stock --brief
./kkwari local stock run stock.read '{"itemId":"ink"}'
```

The stock example returns 42 units. A malformed service response produces `INVALID_RESPONSE`. To test the diagnostic, change the expected stock to 41 in the generated `cases/read.json`. Run the check again and look for `$.expect.stockItem.available`. Restore 42 in the practice copy. Keep the [independent acceptance cases](../tests/acceptance/) intact.

Start with [the cases](../scripts/template-api/cases/), declare permissions and requests in [the contract](../scripts/template-api/contract.json), then implement [the rules](../scripts/template-api/mod.rs). The host performs I/O. Use `./kkwari new tally` for a local calculation. See [Start another workflow](../examples/quickstart/README.md#start-another-workflow) for the stock example.

| What to inspect | Where to look |
| --- | --- |
| Why can’t a user submit twice? | [Vote contract](../engine/features/vote/contract.json) and [handler](../engine/features/vote/mod.rs) |
| Which values and actions may the user see? | [View expectations](../tests/controller/vote.json) and [controller](../runtime/controller.mjs) |
| How can I try the browser without Go? | [Static Wasm examples](../examples/quickstart/README.md#optional-browser-check) |
| How do I compare all native workflows? | `./kkwari check --brief` runs the web, CLI and MCP adapters against native Rust. |

## Read a total or submit an order

Follow the [browser setup](kkwari/folio.md#run-the-live-demo). Run npm commands from the **development repository root**. The three servers each have a `/room` route and a separate database. Stop each with `Ctrl+C`.

| Command | What opens at `/room` |
| --- | --- |
| `npm run dev` | The [live room](http://127.0.0.1:4610/room) and the [store](http://127.0.0.1:4610/shop) share a local account. The server keeps its data between runs. |
| `npm run example:order` | Open the URL printed by the command. The [summary](../examples/order/README.md) lets you review, detach and reattach, with no order confirmation button. Exiting removes the temporary database. |
| `npm run pack:client` followed by the [standalone kit](../examples/client-kit/README.md) command | The original [order screen](http://127.0.0.1:4710/room) can submit a demo order. The replacement in the README just shows the total. |

Extract `dist/kkwari-client-<OS>-<CPU>.tar.gz` into a fresh directory on the same OS and CPU architecture. In the **extracted `kkwari/` directory**, run `./folio -site site -db store.json -port 4710` with ports 4710–4714 free. Keep the SDK, Worker, Wasm and Go executable from the same build together.

Return to the **development repository root** for `./kkwari ui shop totalKrw` and other CLI checks. The kit contains neither the `./kkwari` executable nor the `tests/` directory.

To run another copy of the development app with a fresh database, use a second terminal at the repository root. This [live room](http://127.0.0.1:4810/room) uses ports 4810–4814. The default development app uses 4610–4614.

```sh
./dist/client/folio -site dist/client/site -db "$(mktemp -d)/store.json" -port 4810
```

Start the app **once** per document. A standalone order page uses `startKkwari('shop')`. A view inside the running app receives its controller. Reading another field needs no registration. Add a new route or workflow in [client/registration.mjs](../client/registration.mjs) following the [registration guide (Korean)](client/registration.ko.md). The kit loads `/assets/kkwari.js` as `./kkwari.js` from its sibling file `order.mjs`. Keep the startup code in the [root example](kkwari/folio.md#build-a-view-that-shows-just-the-total) outside render callbacks.

- `shop.totalKrw.getSnapshot()` reads the current amount synchronously. `watch` delivers the first value and then changes. A missing amount differs from a zero balance.
- `shop.view.watch` provides a consistent frame. Show the amount from `frame.row` and use `frame.mutate.review` on the button only when the function exists. A review can change what the user may do while the total stays the same.
- A submission returns the receipt for that action. A newer snapshot can already reflect another update. Use the [order example](../examples/client-kit/order.mjs) for pending results and recovery. The backend verifies authority, stock and price, stores the order and must prevent duplicate writes.
- Detach the view’s subscription when removing the view. Closing the app ends all its work. If access is revoked, clear values and controls. Reloading or closing the tab discards in-memory state.

A simple form with local display state may gain little from a separate Rust build and contract. A good pilot is one rule shared by several views. Change the rule once, check the expected decisions without a UI, then count actual requests and stored results in a browser.

## Reproduce the order handoff

After the [development setup](kkwari/folio.md#run-the-live-demo), use an isolated browser test. It starts its own Go server and database.

```sh
npm run build
npx playwright install chromium
node examples/order/verify.mjs
```

The [order test](../examples/order/verify.mjs) checks that removing and reattaching the summary preserves the Worker and adds no requests or orders. It then runs two independent scenarios. To run only those, use `node scripts/client/verify.mjs --brief delayed handoff`.

The [delayed update](../tests/client/delayed.mjs) permits a review of KRW 31,000 while blocking confirmation until the new amount arrives. In the separate [handoff](../tests/client/handoff.mjs), the backend saves an order. The reply and first status response are lost. The user checks the original order from Vue after all views detach in the same document. Expect one order submission, two **order** status checks, one stored order and no Worker replacement. The test counts feed lookups separately.

The [pre-rename integration record](client/release.ko.md) belongs to Relay at `d37f3a0`. Rerun the tests for a new build. For broader checks, follow [Verify and explore](kkwari/folio.md#verify-and-explore).

[Participation guidelines](../CODE_OF_CONDUCT.md) · [Contributing](../CONTRIBUTING.md) · [Security](../SECURITY.md) · [Release proposal](open-source/proposal.ko.md)

See the [MIT license](../LICENSE) for original code, guides and examples. Private reporting contacts are pending. There is no production support commitment.
