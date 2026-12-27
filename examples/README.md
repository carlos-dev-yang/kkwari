# kkwari examples

[한국어](README.ko.md) · [Install kkwari](../docs/framework/README.md) · [Folio lab](../docs/kkwari/folio.md)

## Choose a starting point

| Try | What to check |
| --- | --- |
| [Change a booklet rule](../docs/framework/booklet.md) | In a new npm app, change the limit from 48 to 40 pages. The old rule accepts 41. After the fix the refusal preserves the previous plan. No browser or service is needed. |
| [Print bench](standalone/README.md) | Switch between two counter views during a stock request. Try a failed read, a retry and a 401. The example supplies a Node server. |
| [Shared counter](renderers/README.md) | Add one in React, Vue and the DOM. Detach all three, add one again and reattach. All three show **4** from the same controller. |
| [Map an existing public GET](../docs/framework/rest.md) | The stock service returns 50 sheets and 8 reserved. The workflow offers 42. |
| [CLI and MCP clients](../docs/framework/headless.md) | Add a unit to make `meter.clear` available. Each process owns an independent, local public session. |
| [Close a panel](../docs/framework/flows.md) | A saved action from that panel expires. Other panels keep using the same workflow. |
| [Print Club](club/README.md) | Sign in with two browser profiles. Order two prints for ₩56,000, check live sales, publish a post and vote. A local Go service saves the changes. |

These exercises use the installed framework. From a full checkout or the development ZIP, run `npm run pack:framework` to create the local tarball in `dist/framework/`. Each guide lists its prerequisites and creates or uses a separate app. In that app use **`./node_modules/.bin/kkwari`**. The package contains the CLI and SDK. `kkwari init` creates an empty Rust project in `engine/`. The example directories supply the screens and services.

## Start Print Club

**For the photo-free source example**, extract [the two source archives](../docs/open-source/checklist.md) side by side. Follow the README in `kkwari-0.4.0-club-source.zip`. Build the local tarball from the framework ZIP at the same revision.

**If you have `print-club.zip`**, follow the [standalone instructions](club/README.md#run-the-standalone-zip) in the extracted app. It includes the tarball and npm lockfile.

**From the full checkout**, install the tools listed in that guide, including Go and the Rust Wasm target. Run these commands at the repository root. The installer builds a copy outside the checkout.

```sh
npm run pack:framework
node scripts/club/isolated.mjs
```

Change to the directory printed as `location`. You can check the [cart review case](club/workflows/market/cases/review.json) before starting the service.

```sh
./node_modules/.bin/kkwari check market --case review --brief
npm start
```

The case reads the cart and adds two prints. Reviewing and going back send **no more requests**. It saves no order. For changes, edit the installed copy under `engine/features/` and rerun the check. Use `npm run build` in the app and restart the service to see your changes in the browser. The checkout's [starter workflows](club/workflows/README.md) seed a new app once.

Use the printed local URL and keep the login codes and `club.json` private. Stop with Ctrl+C. See the [host protocol](../packages/kkwari/HOST.md) to connect your own service.

## Run the 0.2 lab

These commands use the repository launcher **`./kkwari`**. Start at the root of the full checkout or the smaller `kkwari-source-review.zip`. Use Node.js 24+, stable Rust, Cargo and a native linker on macOS or Linux. The first build can download Rust dependencies. These two checks need no npm packages, browser, service or account.

```sh
node examples/quickstart/verify.mjs
node examples/quickstart/practice.mjs
```

- [Five checks](quickstart/README.md) cover a KRW 15,760 quote, a recorded vote, a refused submission, a lost reply and a stale offer sent over MCP.
- The [booklet exercise](quickstart/README.md#change-a-rule) runs in a temporary copy. Expect `PASS`, `EXPECTED FAILURE` at `$.steps[1].reject`, then `PASS`.
- For the [price comparison](index.html) and [quote form](quote.html), follow the [static browser steps](quickstart/README.md#optional-browser-check). Use npm, the Rust Wasm target and Python 3.9+. Try 101, 0 and 101 copies in the [served form](http://127.0.0.1:4185/quote.html).

### Full checkout only

| Goal | Run from the repository root |
| --- | --- |
| [Open Folio](../docs/kkwari/folio.md#run-the-live-demo) | After setup, use `npm run dev` and open the [live room](http://127.0.0.1:4610/room), [store](http://127.0.0.1:4610/shop) and [shared vote](http://127.0.0.1:4610/shared). The live poll uses `gallery`. The native exercise uses `vote`. |
| [Detach a cart summary](order/README.md) | `npm run example:order` prints a temporary URL. Add a print, detach the summary, add a second print in the store and reattach. The total is ₩56,000. |
| [Verify lost replies](order/README.md#reproduce-lost-replies) | After building and installing Playwright Chromium, run `node examples/order/verify.mjs`. Check the [delayed refresh](../tests/client/delayed.mjs) and [lost reply](../tests/client/handoff.mjs) against Go's requests and saved orders. |
| [Replace a view in a browser kit](client-kit/README.md) | `npm run pack:client` creates a kit with a Go executable and built site. [Copy three screen files](order/README.md#copy-the-screen) to change the summary. Run `npm run test:client:kit` in the checkout to check the original kit. |

For earlier experiments, the [price controller](readers/demo.mjs) uses `npm run example:controller`. The [Studio client](agent.mjs) uses `npm run agent -- 201 2` with the [Studio host](../docs/walkthrough.ko.md#기존-studio를-브라우저에서-확인) running. Both have their own server setup.
