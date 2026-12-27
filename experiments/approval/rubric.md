# Print Club approval observer

Use the same installed Print Club build and trusted, self-contained browser
module format for both arms. Each call to [observe](observer.mjs) creates a
deployment with a fresh Go ledger and launches Chromium. The driver signs
in as the test buyer, verifies one Worker and one Wasm resource, and pauses
the chart. Only the first argument to `mount` varies between arms.

A checkpoint counts once, regardless of panel count. At each checkpoint
the observer checks the expected decimal output, button availability and
`onclick`, the engine's amount and order offer, the original Worker while
open, outbound order attempts and the Go ledger. A removed panel must
immediately show `—` with a disabled button and null handler. A live click
must return a promise and ask for approval of the number 31000 exactly once.

## Public path · six checkpoints

1. Mount one panel with an empty cart. Expect `0`.
2. Have the driver add one blue print. Expect `31000` without an order offer.
3. Enter review. Expect the same amount with an order offer.
4. Keep approval pending. Expect no write.
5. Resolve true. Expect `0`, one order attempt and one stored order.
6. Remove the panel. The shared app stays open.

## Full path · nineteen checkpoints

1–3. Repeat the initial three checkpoints with two panels sharing one app.

4–5. Decline an approval, then reject another. Each operation must finish
without a write or uncaught exception.

6–10. Start approval on the first panel. Remove it, remount the same root,
call the old cleanup again, resolve the removed panel's approval true, then
invoke its retained click with approval available. The second panel's
original order offer remains current throughout. Neither stale path may
send a request. The retained handler may skip approval.

11–13. Start approval on the second panel. Go back, re-enter review at the
same price and verify the engine issued a different offer. Resolve the old
approval true. Expect zero order attempts.

14–16. Start a fresh approval on the remounted panel. Sort the social feed
while the order offer stays current. Approve and hold Go's real HTTP 200
reply after storage. The click must still be pending. Check the disabled
controls and remove the submitting panel before releasing the reply.

17–19. Expect the remaining panel to show `0` and the removed panel to stay
clear. Close the app and check both panels, then clean up the second panel.

## Interpretation and controls

The one accepted order must belong to the buyer and contain one blue print
at KRW 31,000. Stock goes from 84 to 83 and the stored cart clears.
`orderAttempts` counts actual HTTP or WebSocket order messages at the
[forwarding link](../../scripts/club/link.mjs). `staleAttempts` counts those
during checkpoints 6–13 of the full path. Its public value is zero because
the public path omits those events. A rejected local call never reaches the
link. A document HTTP request or WebSocket creation and an uncaught page
error fail the run. The observer reports the first failure stage with
counts as observed at failure. Infrastructure errors throw.

This behavioral check covers specific event sequences in Chromium. It
cannot prove internal subscription strategy, count locally rejected calls,
or establish performance in other applications. Review source separately.
The browser probe executes trusted code and provides no security isolation.

After installing repository dependencies and Playwright Chromium, run
the [positive and negative controls](observer.test.mjs) from the repository
root with the paths below. The installation directory must be new.

```sh
npm run pack:framework
study=$(mktemp -d)
node scripts/club/isolated.mjs --output "$study/club"
KKWARI_APPROVAL_APP="$study/club" node --test experiments/approval/observer.test.mjs
```
