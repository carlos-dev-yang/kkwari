# Replace a cart summary without starting another order

[한국어](README.ko.md)

This example needs the full development repository. For a source ZIP, start with the [native checks](../quickstart/README.md). The demo runs the local Folio server with fixed test accounts and a temporary database. Use synthetic data only. There is no payment or shipment.

## Run it

Use Node.js 24+, stable Rust with Cargo and a linker, and Go 1.23+ on macOS or Linux. Run from the repository root. Automated checks also need the project's Playwright Chromium.

```sh
npm ci
rustup target add wasm32-unknown-unknown
npm run build
node examples/order/demo.mjs
```

1. Open the printed loopback URL. Click **새 탭에서 스토어 열기** to open the store in a new tab. Add one **블루 가든** print. The summary shows KRW 28,000 plus KRW 3,000 shipping, total KRW 31,000.
2. In the summary click **금액 검토** (review), then **검토 닫기** (back). With a keyboard, tab to the review button, press Enter to open it and Space to close it without moving focus. Both actions stay local. The summary has no purchase button.
3. Click **요약 떼기** (detach). Add one more print in the store, then click **요약 붙이기** (attach). The total is now KRW 56,000. The tab kept its existing Worker while the UI was detached.
4. Open the review again. Remove one print in the store. The total returns to KRW 31,000 and the summary asks you to review the change. Remove the last print. The total becomes zero and the review button is disabled.
5. Stop the demo with Ctrl+C to remove its temporary data. Closing the browser tab ends that document's app. The example makes no claim about restoring a closed tab.

If an older build lacks `site/assets/kkwari.js` or omits it from the file list, rerun `npm run build` from the repository root.

## Reproduce lost replies

```sh
npx playwright install chromium
node examples/order/verify.mjs
```

The [verifier](verify.mjs) checks the new screen's types and runs three scenarios with fresh local servers. It delays or drops real responses after Go handles the request. Read each row as a separate run.

| Scenario | Required outcome |
| --- | --- |
| New [summary](order.mjs) | Review, back and reattachment send no extra requests. One Worker stays in the summary tab. The cart updates while detached and no order is stored. |
| [Delayed refresh](../../tests/client/delayed.mjs) | Another tab adds a second print. The first tab can review the last known KRW 31,000 and go back. While it checks the latest amount, confirmation is disabled. The total becomes KRW 56,000. No order is stored. |
| [Lost order reply](../../tests/client/handoff.mjs) | Go saves one KRW 31,000 order. All screens detach. Both the order response and the first result lookup are lost. The replacement Vue screen offers **스토어 결과 확인** to check again. Expect one order POST, two order lookups, one database order and zero Worker replacements. |

The summary check tests keyboard controls and 200% text at 320px width. When the other tab removes one print during review, the summary keeps the previous KRW 56,000 visible with **최신 금액 확인 중** (checking the latest amount). The fresh reply ends that review and shows KRW 31,000. Leaving the page or receiving an HTTP 401 from Go clears the amounts and button handlers. The other tab stays usable.

For just the two built-in scenarios, run `node scripts/client/verify.mjs --brief delayed handoff`. The full handoff report also counts three lookups for a separate feed post. Its five lookups include only two for the order. The tests verify the order-specific counts against the server log and the amount against the database.

## Copy the screen

After the build, run these commands from the repository root with ports 4710 through 4714 free. They unpack a [browser kit](../client-kit/README.md) into a fresh directory and replace its default order screen with [room.html](room.html), [order.mjs](order.mjs) and [order.css](order.css).

```sh
(
  set -e
  work=$(mktemp -d "${TMPDIR:-/tmp}/kkwari.XXXXXX")
  node scripts/client/kit.mjs "$work/kit.tar.gz"
  tar -xzf "$work/kit.tar.gz" -C "$work"
  cp examples/order/room.html "$work/kkwari/site/"
  cp examples/order/order.mjs examples/order/order.css "$work/kkwari/site/assets/"
  cd "$work/kkwari"
  pwd
  ./folio -site site -db store.json -port 4710
)
```

Open the [copied summary](http://127.0.0.1:4710/room) and repeat the quantity changes above. Use Ctrl+C to stop. The kit and `store.json` remain in the directory printed by `pwd`. The [demo launcher](demo.mjs) deletes its temporary copy on exit.

The entry point calls `startKkwari('shop')` once. Its sibling import `./kkwari.js` resolves to `/assets/kkwari.js`. Keep the SDK, Worker, Wasm and Go executable from the same build. The screen watches `shop.view` and uses the amount and action from that one frame. Removing the screen unsubscribes it and clears its controls.

## Check a typo in the source file

At the **development repository root**, change the label **금액 검토** in [the original `examples/order/order.mjs`](order.mjs). Then misspell `row?.totalKrw` as `row?.ttoalKrw` in the amount expression and run the command below. The kit's `site/assets/order.mjs` is a separate copy. Edits there have no effect on this check.

```sh
./kkwari ui --check examples/order/order.mjs
```

The type checker should point to the bad field. Restore both changes in the original and rerun the same command. To see source edits in the kit, repeat the copy steps above. To test the kit's default screen with order confirmation, run `npm run test:client:kit` from the development repository root.
