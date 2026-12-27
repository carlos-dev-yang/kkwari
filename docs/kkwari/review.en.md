# Review the kkwari package or the Folio lab

**For an existing npm app**, start with the [0.3 framework guide](../framework/README.md). Use the supplied private `kkwari-0.3.1.tgz`, or run `npm run pack:framework` in the full development ZIP to create it from source. This requires Node.js 24+ and npm, with no lab install. The tarball has no sample app. [Print bench](../../examples/standalone/README.md) and [Shared counter](../../examples/renderers/README.md) are independent optional consumers.

**For the 0.2 lab**, follow the checks below. The `./kkwari` launcher belongs to the lab. It has a different command set from the installed `./node_modules/.bin/kkwari`.

**Without developer tools**, extract `kkwari-introduction.zip` and open `kkwari-proposal.html` or `kkwari-proposal.pdf` offline. This bilingual overview contains no source code.

For the standalone app, use the [Print Club walkthrough](../../examples/club/README.md). The [0.3.1 host report](../framework/host-validation.md) covers authenticated sessions, real writes and streams on macOS and Debian. The [0.3.0 measurements](../framework/validation.md) cover the previous package.

## Choose a source ZIP

Extract one archive and run commands from the directory containing the `kkwari` launcher.

| Archive | Working directory | What you can check |
| --- | --- | --- |
| `kkwari-source-review.zip` | `kkwari-source-review/` | 0.2 lab rules, local fixtures and static Wasm examples |
| `kkwari-development-review.zip` | `kkwari-development-review/` | 0.3 package sources and examples, plus the 0.2 lab, recorded checks and live app with a local Go service |

**In either ZIP**, the [quickstart](../../examples/quickstart/README.md) requires Node.js 24+, stable Rust, Cargo and a native linker on macOS or Linux.
Cargo may download dependencies on first use. The five checks need no npm packages.

```sh
node examples/quickstart/verify.mjs
```

Expect five `PASS` lines. The command line and MCP client both quote KRW 15,760.
The simulated service saves an allowed vote once. A denied vote never reaches it. If a reply is lost, the client checks the original request.

**In the smaller ZIP**, run `rustup target add wasm32-unknown-unknown` and then `npm run verify` to include static Wasm checks in Node. The development ZIP runs a broader suite under the same name.

## Check saved results or run a fresh browser test

**In the development ZIP**, run `npm run evidence:check` before editing. This needs only Node.js 24+ and npm.
It checks the source fingerprint, file hashes and expected outcomes against the records in [`evidence/client-current/`](../../evidence/client-current/).
It performs no build and starts no browser or server.

For a fresh [order test](../../examples/order/README.md), use the quickstart tools plus npm and Go 1.23+ in the development ZIP.

```sh
npm ci
rustup target add wasm32-unknown-unknown
npx playwright install chromium
npm run build
node examples/order/verify.mjs
```

This runs three scenarios in Chromium with local test accounts and temporary databases. It leaves the saved records intact.

## What happens when the screen changes?

In the [handoff test](../../tests/client/handoff.mjs), React submits an order and Go saves it. All views detach while the tab keeps its Worker running.
The test drops the order reply and the first status reply. The replacement Vue view offers **스토어 결과 확인** (check order result).
Checking again uses the original request ID. The server sees one order POST and two order lookups. One KRW 31,000 order remains.

A command receipt describes one submission. A view subscription shows the latest state.
In the [vote test](../../tests/client/platform/signal.mjs), a second person votes while the first view is detached.
On reattachment the view shows two voters. The first receipt still shows one.

To add a live audience counter, use a fresh working copy and follow the [display exercise (Korean)](../client/display.ko.md).
The exercise includes an optional patch and a separate Go route approval. The unmodified app has no `/display` page.

## Scope of the Folio run on 26 December 2026

The archived 0.2 review is available at `kkwari-0.2-review-1`. The current [evidence index](../../evidence/client-current/index.json) covers the subsequent Folio integration run. Its source hash starts with `e6e5772e`. The previous integration run is preserved at `kkwari-0.3-framework-review-1`. It covers the lab and shared code, and excludes the package-only files.

- `quality.json` records 558 Node tests, 14 Rust tests, 87 workflow scenarios and 522 native and Wasm comparisons.
- `matrix.json` contains 531 result rows across 35 groups run in Playwright Chromium, WebKit and isolated Firefox on macOS. A single row can involve multiple tabs. Three more groups ran without a browser.
- `quick.json` shows no extra requests on reattachment in Chromium, installed Firefox and macOS WKWebView.
- `system-tabs.json` records 90 sequential WKWebView navigations with 90 reads and zero writes.
- Android 14 and 16 emulators and iOS 18.3 and 27.3 simulators retained their engines across background transitions. Each completed local review and back commands with zero new HTTP requests, WebSocket messages or connections. Each stored one KRW 56,000 order in Go and cleared private rows on HTTP 401. The [Android launch record](../../evidence/kkwari-review/android-36-launch.json) explains the startup control.

The handoff requires a live document. It gives no guarantee of recovery after a reload, tab closure or a crash.
A real service must still check permissions and prices, prevent duplicate writes and retain each request’s result for lookup.
Physical phones, Safari, production services, payments, hosted CI and AI productivity are outside the scope of these results.
Source release and licensing await approval. External code submissions are closed.
