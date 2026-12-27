# From a local install to a live order

[한국어](host-validation.ko.md) · [Host protocol](../../packages/kkwari/HOST.md) · [Run Print Club](../../examples/club/README.md) · [Previous package](validation.md)

**26 December 2026 · Private review of 0.3.1**

Print Club built and ran on a machine with no kkwari checkout. Its only npm dependency was `kkwari`. The app supplied four Rust workflows, its own UI and a Go service. At runtime the browser talked directly to Go. No Node process or server-side Rust engine was running.

**0.3.0** passed all 102 native runs of the same 34 cases. Its browser build stopped at `$.commands` in `gallery` with `NO_PUBLIC_ENTRY`. **0.3.1** validates signed-in entry points against the permissions in `engine/host.json`. The 27 commands kept their access restrictions. The build compared 204 native and Wasm runs and checked the views 50 times. [Package and build records](../../evidence/framework/host/installation.json)

## Reproduce without the development repository

Extract `print-club.zip` into an empty directory and enter `print-club`. Keep the run-only archive in a separate directory. See [tool versions and a walkthrough for two accounts](../../examples/club/README.md).

```sh
npm ci --offline --ignore-scripts --no-audit --no-fund
npm test
npm run build
npm run server
npm start
```

The source ZIP contains 87 app files, a lockfile and the npm tarball. The installation records count 87 input files when generating the lockfile or 88 when reusing it. The tarball is counted separately in both runs. The offline flag applies to the npm install. A fresh machine needs Node.js 24+, npm, Go 1.23+, Rust with the `wasm32-unknown-unknown` target and a native linker. The first Cargo and Go builds can download dependencies. On macOS arm64 the run-only bundle starts with `./club -addr 127.0.0.1:0 -data club.json`.

Open the printed URL in two different browser profiles. Sign in as `mina` and `jun` with the corresponding codes. When Mina orders two Blue Garden prints, Jun's live sales rise to ₩56,000. Jun cannot read Mina's order history. Two tabs in the same profile share a login. Each document owns a separate engine.

## Where a change takes effect

| Owner | Responsibilities | What we checked |
| --- | --- | --- |
| View | Input, display, drafts and subscriptions | `controller.watch` supplies the current view. `send` returns a receipt for one submission. The view sends an action from the current offer list. |
| Worker | Session binding, HTTP, WebSocket, SSE, reconnects, ordering and duplicate notifications | A document with four workflows used one Worker and one Wasm download. The app kept processing changes with no subscribers. |
| Rust/Wasm | State transitions, shipping and totals, response validation, next requests and available actions | A second print invalidated the old confirmation. A lost receipt led to a lookup using the original reference. |
| App's Go service | Login and session cookie, final authorization, stock and price checks, storage and notifications | The server kept orders and posts across restarts. Old cookies and access codes received 401. |

The [app configuration](../../examples/club/host.json) routes cart and ballot changes over WebSocket and feed and chart changes over SSE. Orders use HTTP. Vote commands use WebSocket. A revision prompts a workflow read. Renderers have no channel or revision bookkeeping.

**A subscription reports the latest view.** With 12 consecutive posts and delayed reads, intermediate revisions reached the UI and the final revision was 13. Outdated write actions stayed unavailable while the view caught up. A product that must show every event, such as an execution history, needs an authoritative history query and a workflow that exposes its records.

## Distinguishing failure modes

We used the [acceptance criteria](../../scripts/club/acceptance.md) and [Go storage rules](../../examples/club/server/acceptance.md). The tests delayed or dropped real traffic. We checked the displayed state, outbound operations and stored data separately.

| Condition | Observed result |
| --- | --- |
| Block traffic, then review the order, go back and sort the feed four times | 12 local transitions, zero HTTP requests and zero WebSocket sends. Inbound keepalives were separate. |
| Two customers compete for the last print | One 200, one 409 and one ₩29,000 order. |
| Lose the response body after a commit | `market.order → market.status` and `gallery.cast → gallery.status`. The vote recovery read used HTTP. |
| Close the connection before any order response headers arrive | Chromium and Firefox sent two orders with the same reference in these runs. WebKit sent an order and then a status read. Each run stored one ₩31,000 order. The service must deduplicate by operation reference. |
| Keep both channels up but fail cart and chart reads | Only those workflows showed `delayed`. A disconnect took precedence as `reconnecting`. The warning returned with the old ₩31,000 on reconnect and reattachment. A verified ₩56,000 restored `online`. No orders were saved. |
| Sign in again as the same or a different person during a delayed or lost logout | Each of the four tests sent one logout POST. The new cookie and draft survived. Missing and stale session identifiers both received 403. Each new session saved one post under the correct identity. |

In an earlier Firefox test the tool marked a response as finished, then no new document request arrived. We moved the delay to a local HTTP link in front of the real service. The test now observes the server's 204 separately from browser receipt or loss. Both operating systems passed. The original stall's internal cause remains unknown.

## Changing the environment

- **Clean installation.** We transferred the source ZIP into a Debian 13 arm64 VM with no host mounts. The first install used empty npm, Cargo and Go caches. A second build with cached dependencies produced identical Wasm and Go binaries. Independent macOS arm64 builds also matched on that system.
- **Run-only deployment.** The runtime directory contained only `club`, `web/` and `dist/kkwari/`. Go ran with an empty `PATH`. We compared all 29 served assets byte for byte. Chromium 151, Firefox 153 and WebKit 26.5 each ran eight scenarios and a server restart on [macOS](../../evidence/framework/host/macos.json) and [Debian](../../evidence/framework/host/debian.json). Playwright Firefox on macOS used an isolated application identifier.
- **Cross-platform service.** Wasm measured 315,818 bytes on macOS and 315,026 on Debian. The protocol IDs matched and the build IDs differed. The cause of the size difference remains open. We served each complete client on the other OS's Go binary and repeated the Chromium scenarios in both directions. Installed Firefox 162 and the macOS system WKWebView also shared a service for orders, the chart and voting. [Cross-platform results](../../evidence/framework/host/cross.json)
- **Three browsers on one server.** We rotated the buyer, another member and the curator through Chromium, WebKit and Firefox on macOS. The buyer also had a second tab open. Two independent passes of the three rotations produced the same outcomes. In each round Go recorded 13 operations, including one ₩56,000 order, its cancellation and a comment. Stock returned to 84. The second member saw the sales chart change and had no access to the order. [Role assignments and results](../../evidence/framework/host/together.json)
- **Replaceable views.** In all six OS/browser combinations we detached and reattached React 19, Vue 3 and DOM views, taking subscriptions from three to zero and back. A sibling tab edited the cart. The first value on all three views was ₩56,000. Three stale actions returned `STALE_VIEW` and three revoked actions returned `FORBIDDEN` with no outbound writes. One fresh order was stored. Adding a fifth, public stock workflow also showed the correct 84 → 83 → 84 stock movement on purchase and cancellation.
- **A different service.** A warehouse app used different paths and role names. We checked four invalid configurations and twelve rejected sessions. Four mismatches among the page, Worker, configuration and Wasm failed with `INCOMPATIBLE` before any session or business request. [Renderer and app results](../../evidence/framework/host/consumers.json)
- **Documentation.** We checked eight English and Korean pages at six widths with keyboard navigation, language switching, 100% and 200% text, and JavaScript disabled. WebKit had opened a local archive as a page. Offline pages now display the bundled file paths. Over HTTP the site offers downloads. [Site and app checks](../../evidence/framework/host/site.json)

## Cost of a rule change

Measured on an Apple M3 Pro with Node 26.8.1, Rust 1.93.0 and Go 1.26.3. The app's first build started with empty build directories and the toolchains and dependency sources already available. [Measurements and individual runs](../../evidence/framework/host/timings.json)

| Operation | Elapsed time |
| --- | ---: |
| First complete external app assembly, one run | 15.47 s |
| Native check and subsequent browser build within that run | 6.84 s / 6.71 s |
| First switch from the full set to one cart case and back | 2.47 s / 1.81 s |
| One case / cart suite / all four workflows, median of three each | 0.53 s / 0.62 s / 1.04 s |
| Unchanged build, median of three | 1.43 s |
| Affected case after a rule edit / subsequent build, median of three | 2.04 s / 4.57 s |

In a disposable copy we lowered a ten-print limit to five, then four, then three. At each step a new case first failed under the previous rule. In a separate test a one-won error failed at `$.expect.storefront.totalKrw` and the previous deployment stayed intact. Restoring the original rule reproduced all original output bytes.

Counting hard links once, `.kkwari` occupied 135.7 MB after assembly and 143.6 MB after switching check scope. It stayed at 143.6 MB across three unchanged builds, the edits and restoration. `context market --case free` provided four files totaling 27,757 bytes. We did not measure model token savings or an AI productivity increase.

In seven fresh local Chromium contexts, the median from post-login navigation start to four online panels and enabled cart controls was 40.9 ms. The Wasm response took 0.5 ms. The interval from the end of that response to starting the session request was 3.4 ms and included byte checks, compilation, module setup and imports. These local timings do not measure paint completion, production network latency or sustainable load.

## Reproduce from the development repository

```sh
npm ci --ignore-scripts
./node_modules/.bin/playwright install chromium firefox webkit
npm run test:framework
KKWARI_BROWSERS=chromium,firefox,webkit npm run test:framework:web
KKWARI_BROWSERS=chromium,firefox,webkit npm run test:club
node scripts/club/measure.mjs
```

On macOS, if Playwright's Firefox fails to start, split the club check into `KKWARI_BROWSERS=chromium,webkit npm run test:club` and `node scripts/client/mac-firefox.mjs --club`. For individual checks, set `APP` to the absolute path of an [assembled app](../open-source/README.md).

```sh
node scripts/club/verify.mjs --app "$APP"
node scripts/club/verify.mjs --app "$APP" --together
node scripts/club/ui.mjs "$APP" --disconnect
node scripts/club/renderers.mjs "$APP"
node scripts/club/startup.mjs "$APP"
```

`--together` always uses all three browser engines. On macOS the isolated Firefox launcher also works for this check with `node scripts/client/mac-firefox.mjs --club --app "$APP" --together`. Use the full per-browser `--app` report when creating a run-only ZIP. The packaging step checks the reported scenarios against the acceptance criteria and compares the browser assets, binding, Wasm and Go binary to the checked build.

The renderer check needs the installed app's `node_modules`. On macOS with Firefox and Swift installed, `node scripts/club/platform.mjs "$APP"` runs the additional system browser test. The [Folio lab checks](../kkwari/review.en.md) remain separate.

**Limits.** Services need to implement the declared session, request and notification formats. Existing APIs with other payloads need translation at the service boundary. Print Club uses local access codes and a single Go process with file storage. Production identity, real payments, multi-server consistency, load testing and external deployment remain untested. [Publication approval](../open-source/README.md) is separate.
