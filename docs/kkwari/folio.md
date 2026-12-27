# Folio and the development examples

[한국어](folio.ko.md) · [Install kkwari in your app](../../README.md) · [All examples](../../examples/README.md)

Folio is an optional demo of a cart and orders shared across views. Run these commands from the **full development repository** unless a step takes you into the unpacked browser kit. Here `./kkwari` is the repository launcher for the examples. Your own npm app uses its locally installed CLI. The kit below loads Folio’s SDK from its own assets.

## Start without a UI

On macOS or Linux, use Node.js 24+, current stable Rust with Cargo and a native linker. In the checkout or either extracted source ZIP, start in the directory containing the `kkwari` file. Cargo may download dependencies on the first build. This step needs no npm packages or running server.

```sh
node examples/quickstart/verify.mjs
```

Expect five `PASS` lines. The CLI and a local Model Context Protocol (MCP) client calculate the same quote. The vote examples use a simulated service to test an allowed submission, denied access and a lost reply. See the [quickstart](../../examples/quickstart/README.md) for the requests behind each result.

```sh
./kkwari local edition run edition.quote '{"copies":101,"inks":2}'
```

Printing 101 copies in two colours takes 61 sheets and 122 impressions. The total is **KRW 15,760**. Compare the [calculation](../../engine/features/edition/rules.rs) with the [expected result](../../engine/features/edition/cases/quote.json). The quote makes no service request and creates no order.

The [booklet exercise](../../examples/quickstart/README.md#change-a-rule) lowers the binding limit from 48 pages to 40.

```sh
node examples/quickstart/practice.mjs
```

Expect `PASS` → `EXPECTED FAILURE` → `PASS`. The middle line points to the old rule accepting 41 pages. The new rule accepts 40 pages and rejects 41. The exercise uses a temporary copy.

## Run the live demo

The remaining sections require the full development checkout. For the smaller source review ZIP, follow its own README. Add Go 1.23+ and leave ports 4610–4614 free.

```sh
npm ci
rustup target add wasm32-unknown-unknown
npm run dev
```

1. Open the [live room](http://127.0.0.1:4610/room) and the [store](http://127.0.0.1:4610/shop) in separate tabs. Both use the same local account.
2. If the cart contains any items, empty it in the store first. Click **장바구니에 담기** (Add to cart) in the live room. The print costs KRW 28,000 and shipping adds KRW 3,000. The total is **KRW 31,000**.
3. In the store tab, press **+** next to Blue Garden (블루 가든). Two prints qualify for free shipping. Both views update to **KRW 56,000**.

The [order rules](../../engine/features/market/mod.rs) run in a browser Worker. The Go server checks permissions, stock and price before saving. The demo uses local accounts and keeps data on disk. Use only synthetic data. No payment is taken. Stop it with `Ctrl+C`.

Next, run `npm run example:order` to try the [order example](../../examples/order/README.md) with a temporary database. Open the URL it prints, then add a Blue Garden print in the store. Detach the summary, add a second print and reattach the summary. This summary lets you review the amount but has no order confirmation button. Stop with `Ctrl+C` to discard the temporary data.

## Build a view that shows just the total

```sh
./kkwari ui shop totalKrw
./kkwari check market --brief
npm run pack:client
```

The first command shows the type and an example for the total. The second checks the order scenarios. Extract the archive printed by the last command into a **fresh directory**. Use the same OS and CPU architecture as the build machine. Replace `kkwari/site/assets/order.mjs` in the [browser kit](../../examples/client-kit/README.md) with this module. The label matches the Korean UI. The import resolves to `/assets/kkwari.js` in the browser.

```js
import { startKkwari, readers, KkwariError } from './kkwari.js'

const total = document.createElement('output')
total.setAttribute('aria-label', '장바구니 합계 (KRW)')
document.querySelector('main')?.replaceChildren('KRW ', total)
try {
  const app = await startKkwari('shop', {
    observe(event) {
      if (event.type === 'terminal') total.value = '—'
    },
  })
  const { shop } = readers(app.controller)
  const detach = shop.totalKrw.watch(value => {
    total.value = value?.toLocaleString('ko-KR') ?? '—'
  })
  window.addEventListener('pagehide', event => {
    if (!event.persisted) detach()
  })
} catch (error) {
  total.value = error instanceof KkwariError ? error.code : '—'
}
```

Leave ports 4710–4714 free. In the extracted `kkwari` directory containing both `folio` and `site/`, run the following command.

```sh
./folio -site site -db store.json -port 4710
```

Open the [total view](http://127.0.0.1:4710/room). Click **스토어 열기** (Open store). In the new tab, add one Blue Garden print, then another. The first tab shows **KRW 0 → 31,000 → 56,000** including shipping. If access is revoked, `—` replaces the amount. Stop the server with `Ctrl+C`.

To add a button, read the [values and available actions](../walkthrough.en.md#read-a-total-or-submit-an-order) together. In the full app, use the existing controller. Follow the [registration guide (Korean)](../client/registration.ko.md) only to add a route or workflow.

## Verify and explore

Return to the repository root. Add Python 3.9+ to the browser setup above. Run local checks in a shell with no production service credentials.

```sh
rustup component add rustfmt clippy
npx playwright install chromium
npm run verify
```

- Follow the [review guide](review.en.md) to choose a ZIP, check the recorded observations with `npm run evidence:check` or run a fresh browser test. The [0.2 test notes (Korean)](../client/kkwari-release.ko.md) cover scheduling, stored orders and browser limitations.
- The [developer guide](../walkthrough.en.md) covers the CLI, MCP, browser kit and independent checks. The [architecture guide](README.md) and [documentation index](../README.md) are in Korean.
- Upgrading from 0.1? See the [0.2 migration guide (Korean)](rename.ko.md) for SDK names and existing data paths.
- The [order handoff test](../../tests/client/handoff.mjs) shows how a Vue view can check an order submitted in React after the reply goes missing in the same browser document.
- [Review bundles (Korean)](../open-source/README.md) · [Source release proposal (Korean)](../open-source/proposal.ko.md) · [Security](../../SECURITY.md) · [Code of conduct](../../CODE_OF_CONDUCT.md)
