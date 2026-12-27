# Four failures a passing test can miss

[한국어](failures.ko.md) · [Design principles in Korean](../principles.ko.md)

Before an automation client can act on a reply, it needs to know what that reply establishes.

Suppose the server saves an order and the connection drops before the reply arrives. By the time the client reconnects, the order is missing from the recent list. Every screen shows the same list and the engine tests pass. Is it safe for the app to resubmit automatically?

The missing evidence is **the server's result for the original request key**. Every screen can agree on the list and still leave that question unanswered. The next three cases cover a missed revocation during subscription, invalid test input and a discrepancy between the engine and the display.

## Test environment

The commands below ran at the root of the full development checkout at `f971e88`. Install Node.js 24+, Go 1.23+ and Rust, then run `rustup target add wasm32-unknown-unknown` and `npm ci`. The first three cases run without a UI. The fourth also ran in Chromium using the [installed package test setup](../framework/README.md). Only the comparisons between commits require Git history.

## 1. A saved order missing from the recent list

The initial assumption was that the latest row would show whether the last submission succeeded. What if the screen changes before the reply arrives, or enough new orders arrive to push the first one off the list?

```sh
node --test tests/client/completion.test.mjs
npm run build && node docs/client/controller-probe.mjs
```

- In the [delayed reply test](../../tests/client/completion.test.mjs), the cart total reached ₩56,000 before the reply to an earlier quantity change arrived. Its receipt still showed ₩31,000. `confirmed(receipt)` was `true` and `isCurrent(receipt)` was `false`. The earlier change succeeded, yet rendering its receipt would have rolled the total back to ₩31,000.
- In the [Wasm and Go test](../client/controller-probe.mjs), all 31 order numbers in the receipts matched the stored numbers in sequence. The first `orders` list from a fresh controller contained only the most recent 30. The server had saved the first order even though it was missing from that list.

The earlier Rust code looked for the order in the recent list to verify the result. A longer list would hit the same limit after a longer interruption. Two orders can cost the same, so [the price alone cannot identify an order](../../tests/client/order-observations.test.mjs).

Since `33dc298`, [Go](../../backend/folio/market.go) has returned the order for the original request in a separate `confirmed` field. [Rust](../../engine/features/market/mod.rs) checks the order number, consistency with the list and whether the amount and quantity match what the buyer reviewed. In `9dc7aac`, [receipt tracking](../../adapters/recovery.mjs) began tying the original submission only to an authorized status check in the same workflow.

```sh
node scripts/build.mjs
node --test --test-name-pattern='an old confirmed order' tests/folio/go-workflows.mjs
```

A separate [regression test with native Rust and Go](../../tests/folio/go-workflows.mjs) dropped both the order reply and the first status reply, then saved 31 more orders. The next `market.status` returned the first order number. The test recorded 32 order requests and 32 saved orders. Recovery never resubmitted the first order.

### Latest values and event history

In the Wasm test, `watch` observed ₩0 → ₩31,000 → ₩56,000. [`changes()`](../../runtime/controller.mjs) keeps only the latest unread value, so a slow subscriber saw ₩0 followed directly by ₩56,000. The [order history query](../client/order-history.ko.md) can retrieve older orders, each with its status at the time of the query. Replaying every transition would require recording each change as it happens.

## 2. A revocation lost during subscription

With the same permissions and updates, changing the order of subscription should leave the first value and the outcome of revocation unchanged. In the [registration test](../../tests/client/owned-lifetime.test.mjs), `hook.subscribe` updates another workflow or revokes access while registration is in progress.

```sh
node --test tests/client/owned-lifetime.test.mjs
node experiments/ownership/verify.mjs
```

The historical comparison used a separate copy of `26620bd`. To reproduce it, copy `tests/client/owned-lifetime.test.mjs` from the next commit, `7bc8499`, into the same path and run the registration and shutdown cases.

| Trigger | Observed at `26620bd` | Verified at `7bc8499` and `f971e88` |
| --- | --- | --- |
| Cart update during registration | First read stayed at ₩31,000 | Initial and current reads both return ₩56,000 |
| `feed` access revoked while attaching `shop → hook → feed` | `openApp` succeeded | Opening fails with `FORBIDDEN` |
| Cleanup callback submits through a retained `shop` | `market.adjust` reached the transport | The child controller has no rows or actions and sends nothing |

An update could land between the first read and the start of the subscription. Enforcing a fixed order would leave the same gap whenever a different workflow triggered the update. Shutdown had a similar problem. Clearing one workflow and immediately notifying its observers left time for a callback to use another workflow that was still active.

The [controller](../../runtime/controller.mjs) now reads each workflow again as soon as its subscription is in place. Earlier subscriptions are already listening. During shutdown, the [app](../../runtime/app.mjs) blocks reads and submissions across all its workflows before notifying cleanup observers.

The [test that varies registration and shutdown order](../../experiments/ownership/verify.mjs) recorded zero `sends`. That figure counts attempts at an in-memory transport. Only the server can confirm whether it saved a request that went out before the revocation arrived.

## 3. A lost reply triggered by the string `"false"`

If all execution paths agree, did they interpret the input correctly? The [original report](../engine-goals.ko.md) describes setting `drop` to the string `"false"` or the number `1` in the [lost reply scenario](../../scenarios/lost-reply.json). Both triggered reply loss and all six comparisons passed. JavaScript treats both values as true in a conditional. Every path shared the same mistake in the mock.

The earliest preserved commit, `c486a7d`, already includes the rejection test. The original report is the only evidence here for the behavior before the fix.

```sh
node -e 'const s = require("./scenarios/lost-reply.json")
s.steps[2].faults.drop = "false"
console.log(JSON.stringify(s))' | ./kkwari local booking verify - --json
```

At `f971e88`, changing only the value of `drop` in this command reveals why the same exit code can point to different failures.

| Value of `drop` | Result |
| --- | --- |
| String `"false"` | Validation reports `INVALID_TYPE` at `$.steps[2].faults.drop` before execution. The expected type is `boolean` and the actual type is `string`. Both `runs` and `effects` are 0. Exit code 1. |
| Boolean `false` | Execution starts. The reply arrives, so the client skips `reservation.status`. The scenario expects a lost reply and fails with exit code 1. |
| Original value `true` | The client sends `reservation.confirm` once and checks the result with `reservation.status`. The scenario passes. |

Checking only `drop === true` would silently turn invalid values into normal replies. The [Rust scenario validator](../../engine/src/guard/scenario.rs) checks types and allowed combinations across the fault settings before execution. A well-typed scenario still needs an independent check of the business outcome.

After running `node scripts/build.mjs` in section 1, run `node --test tests/input.test.mjs`. The [input regression tests](../../tests/input.test.mjs) distinguish missing fields from invalid values and also check boolean `false` against the expectation for a normal reply.

## 4. An engine value of 1 and a displayed value of 2

Even when every screen reads the same engine value, a renderer can change it on the way to the display. To see whether the checks would catch that difference, the test deliberately introduced a defect in `views.mjs` in a temporary copy of `examples/renderers`.

```sh
node --test packages/kkwari/test/rendered-view.test.mjs
npm run test:framework:web
```

The first command [tests the comparison function](../../packages/kkwari/test/rendered-view.test.mjs). It must catch a controller and screens that all agree on the wrong answer. It allows different wording on each screen but must catch an enabled button for an unavailable action.

The second command runs the installed package in Chromium. In the [test copy](../../scripts/framework/web.mjs), only the DOM output code added one to the value. The Wasm hash stayed the same. After one click on the React add button, the controller's `meterCount` was 1 and the DOM text was `"2"`. Under `caught`, the [installed package test](../../packages/kkwari/test/renderers.mjs) recorded `step: "React add"`, `layer: "DOM"`, expected text `"1"` and actual text `"2"`. The suite passes only if it detects that precise discrepancy.

Comparing screens to one another would miss a shared error. The [browser check](../../examples/renderers/test/browser.mjs) added in `2650c08` specifies expected controller rows and available actions alongside each screen's text and button state. It reads those values in one browser turn and retries within a time limit to allow for rendering delays. The unmodified screen displayed the correct value. This check can miss transient text during updates and does not assess pixel layout or every accessibility issue.

### Lost input in the rate editor

A separate lab app had a real rendering bug. An editor would type a new unit price and click **단가 변경** (Change price). Rebuilding the form on every update discarded the typed value and focus. Allowing another edit as soon as a read finished could also let the form reuse the previous write action.

In `0669a60` the [renderer](../../examples/readers/actions.mjs) began keeping each action's input mounted and disabling submission during the request. The [service](../../server/rates.mjs) issues a fresh write reference once it confirms the save. This keeps the draft price separate from the confirmed price.

Run `npm run build:tools` followed by `npm run test:controller` in the development checkout. The [browser test](../../tests/controller-browser.mjs) checks that the input node stays in place, that a second submission is blocked while the first is pending and that React and Vue show the prices in the expected order. In the [test records](../../evidence/framework/v0.4/pricing-lab.json) added in `eb48054`, the input survived a change from ₩1,000 to ₩1,100, back to ₩1,000 and a fresh read. The public estimate returned to ₩28,060 while the saved receipt kept its original ₩28,360.
