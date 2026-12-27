# Testing kkwari 0.4.0 from an empty app

[한국어](README.ko.md) · [Install](../../../README.md) · [Try the two-user shop](../../../examples/club/README.md) · [Design question](../../../docs/research/README.md) · [Before publication](../../../docs/open-source/checklist.md)

**Can a closed panel still submit an order while another panel shows the same valid order?** The order revision alone cannot tell them apart. We checked what each panel displayed, what crossed the network and what the service stored. We also tested the reverse case, when the order had reached storage before the panel disappeared.

**Which build is this?** The 0.4.0 review package with the revised guides is 150,367 bytes, SHA-256 `47352bcc4a5e5b93777b62d5e5bb0ac714a3c8ed59784725262f8a53666beaa6`. The extracted files differ from the previous review in both READMEs, the description and author in `package.json` and the copyright notice in `LICENSE`. The other 100 files, including the runtime, match byte for byte. The service and cost measurements below used the builds identified in the original records.

## What ran

- The [install and service report](club.json) identifies the 149,614-byte `kkwari-0.4.0.tgz` by SHA-256, `f3ac7978844935163d5bf0674705827374e52e478975d768f7d3becd2b3c21be`. The npm tool, app and test driver have separate file sets.
- We installed with an empty npm cache outside the checkout. Orders, sales, posts and voting used 27 commands in 34 cases. The native check ran them 102 times with 25 view checks. The build compared native and Wasm over 204 runs with 50 view checks. The Go service passed 28 tests, the race detector and `vet`.
- Only a browser and the local Go service were needed at runtime. After login each document had one Worker, one Wasm instance and one controller. Each view received the current values and available actions. Rust chose calculations and request order. The Worker handled HTTP, WebSocket and SSE. Go checked authority and current terms before saving. Tabs were independent.
- We separately extracted the [source app](unzip-source.json) and the [macOS arm64 runtime](unzip-runtime.json) and ran both in Chromium. The rebuilt source produced the same served assets, Wasm and Go binary as the original. These records cover the review copy with the original photographs.

## Does the source pair work without the checkout?

We extracted the [framework sources](../../../scripts/open-source/candidate.py) and [photo-free Print Club companion](../../../scripts/open-source/club_source.py) independently. The rebuilt tarball matched the development package byte for byte. We copied only that tarball into the companion and used separate empty npm caches for `install` and `ci`. Rust and Go used the local toolchains and dependency caches. The [paired ZIP test](../../../scripts/open-source/test_club_source.py) also passed with Node 24.11.1 on Chromium and WebKit.

- Six CSS prints replaced one image. The served file count went from 31 to 30. The asset and Go binary hashes changed. The workflow sources, screen logic, Wasm SHA-256 and build ID stayed the same. The two reports cannot substitute for each other.
- [Chromium and WebKit](companion.json) and [Firefox](companion-firefox.json) covered storage, lost replies, reconnection, revocation and interrupted sign-out. The [simultaneous run](companion-together.json) rotated three browsers through buyer, peer and curator three times. Each round recorded one order and 84 prints in stock after cancellation.
- [Chromium and WebKit](companion-views.json) and [Firefox](companion-views-firefox.json) detached React, Vue and the DOM together. Each returned to ₩56,000 without a request on reattachment. The default app requires neither UI library.

An [installation regression](../../../scripts/framework/peers.test.mjs) exposed a lost app dependency on npm 11.6.2. We removed two peer fields in `package.json`. The other 103 files matched the approval archive. On Node 24.11.1 and 26.8.1 we installed React 19.3.1, React DOM, Vue 3.5.48 and esbuild in the consumer first. Adding the framework preserved all 53 existing lock entries in both configurations on the same machine. We reinstalled, built and compared three views with the controller in Chromium. The separate five-combination resolver test checks preservation only, including for older UI versions.

We also ran [all nine submitted versions](order-companion.json) from the delayed approval study against the photo-free server. Each version passed 19 checks. Each run saved one ₩31,000 order and sent no stale approval. Replaying existing code checks compatibility and adds no new authoring trials.

## Can I build on Linux and serve on macOS?

We started a Debian 13.4 arm64 VM with no host filesystem mounted. The only project inputs were the two source ZIPs at `755b62a`. The [record](portability.json) lists both digests. Regenerating the ZIPs at a later commit changes their provenance. The package assembled on Linux matched the macOS tarball byte for byte. Rust and Go downloaded dependencies on the first run. In a separate directory, `npm ci --offline` used a fresh npm cache, the same lock and local tarball. Cargo and Go used cached dependencies. Both Linux builds produced identical client files and Go executables.

We added the test driver **after** building the app. The Debian service passed 28 Go tests with the race detector, plus module verification and `go vet`. Chromium, WebKit and Firefox each exercised the service and swapped views. The browsers took turns as buyer, second user and moderator. Each round saved one order for ₩56,000 and restored stock to 84 on cancellation.

The Wasm files differed even with the same Rust 1.93.0, lockfile and target. Linux produced 315,098 bytes and macOS 315,890. We did not establish the compiler-level cause. We transferred the complete `dist/kkwari` directory in both directions and ran all 11 service scenarios in Chromium against the destination's own Go executable. Both combinations passed.

**Deploy the generated directory as a unit.** The [pair check](../../../scripts/club/build-pair.mjs) tries all four combinations in temporary copies on macOS. Each run starts a fresh local server with the same Go executable. Both complete builds opened the four workflows. With the other build's Wasm alone, both stopped with `INCOMPATIBLE` and zero API messages after login. The version label alone cannot identify a deployable set.

To repeat the Linux checks, build the [source pair](../../../docs/open-source/README.md) as described in each archive. Set `APP` to the absolute path of the built photo-free app. Run the following in a separate test checkout with Playwright installed. For the last line, set `OTHER` to a second copy containing a different complete build of the same app. The last check uses Chromium only.

```sh
export KKWARI_BROWSERS=chromium,webkit,firefox
node scripts/club/verify.mjs --app "$APP" --companion
node scripts/club/renderers.mjs "$APP"
node scripts/club/verify.mjs --app "$APP" --companion --together
node scripts/club/build-pair.mjs "$APP" "$OTHER/dist/kkwari"
```

## Can the tests tell different problems apart?

| Condition | Observation | Check |
| --- | --- | --- |
| Remove and restore React, Vue and DOM | 3→0→3 subscribers. ₩31,000 pending, ₩56,000 on first reattachment. No traffic from reattachment or a stale action | [Renderer check](../../../scripts/club/renderers.mjs), [Firefox](renderers-firefox.json) |
| Two panels still agree on the same price | Detached action returned `STALE_VIEW`. Zero stale messages or saves. An admitted order completed once for ₩31,000 after detachment | [Panel check](../../../scripts/club/panels.mjs), [Firefox](panels-firefox.json) |
| Review and go back with the network blocked | 12 local actions per browser, zero business HTTP or WebSocket sends. A purchase still needs the service | [Network check](../../../scripts/club/faults.mjs) |
| Lose a reply after an order or vote | `market.order → market.status` and `gallery.cast → gallery.status`. One order saved. A reset before headers could repeat the request under the same reference and still save once | [Traces](club.json) under `faults` and `resetBeforeHeaders` |
| Two buyers compete for one print | HTTP 200 and 409, one sale. After restart old credentials failed and stored transactions remained | [Firefox](firefox.json) under `race` and `restart` |
| Late chart result and slow feed | An older chart reply was ignored. With 12 saved posts the feed caught up to revision 13 and could skip intermediate states | [Continuous updates](../../../scripts/club/continuous.mjs) |
| Deliberately add one again in the view | The build passed. All three browsers caught controller value 1 and DOM value 2 | [Counter results](counters.json) |

[Three simultaneous browsers](together.json) rotated the buyer, peer and curator roles three times. In each round four documents agreed on a ₩56,000 order, stock of 84 after cancellation, a comment and the next voting round. We recorded zero JS errors. These tests cover the supplied event sequences. Views must still call `detach()`. Code that connects directly to a service can bypass the framework. A snapshot subscription can skip intermediate states. Use a command receipt for the outcome of one submission and server history for all transactions.

The [Firefox clean install](club-firefox.json) matched the Chromium and WebKit assets, Wasm and Go binary. A fifth workflow added a public stock read to the four signed-in modules. On each browser one Worker served that mixed app, with inventory 84→83→84 around one ₩31,000 order and cancellation. For the full Firefox run on macOS use `node scripts/client/mac-firefox.mjs --club`.

Run `npm run test:framework:existing` to repeat the [consumer installs](existing-ui.json). The [driver](../../../scripts/framework/existing-ui.mjs) needs cached npm metadata and packages. It runs offline. If necessary, populate the cache with the React, Vue and esbuild installation steps in the [counter guide](../../../examples/renderers/README.md). On npm 11.6.2 the approval package failed this test by adding `peer: true` to `node_modules/vue`. Package counts vary by platform. Each run compares every original lock entry with its own baseline.

## What was slow?

We measured on macOS 27.3 arm64 with Node.js 26.8.1, npm 11.19.0, Rust 1.93.0 and Go 1.26.3. Playwright used Chromium 151.0.7922.34, Firefox 153.0 and WebKit 26.5. On macOS we used a temporary copy of Playwright Firefox with an isolated application data name.

The timings below and the counter/stock comparison used the [approval study package](../../approval/summary.json), SHA-256 `0c8cfb296a10fab4415ea6c1283a0c47d856296a32e4856531997c56260808c8`. We kept these measurements from before the peer metadata change. The order app's Wasm, Go binary and served assets match the current review build.

| [Print Club measurements](club-cost.json) | Observation |
| --- | ---: |
| First assembly in an empty directory | 17.504 s |
| First check / build, already included above | 7.550 s / 7.747 s |
| First switch to a single workflow / back to all | 2.454 s / 1.823 s |
| Repeated checks for one case / orders / everything | 0.487 s / 0.598 s / 0.911 s |
| Unchanged build / build after a purchase-limit edit | 1.295 s / 3.959 s |
| Detect one extra won / reject the bad build | 1.828 s / 2.165 s |
| Cache after assembly / switching scope / restoring the rule | 135,909,702 / 143,821,473 / 143,821,473 bytes |

Repeated figures are medians of three runs. The free-shipping context returned four files and 27,757 bytes. The injected defect failed at `$.expect.storefront.totalKrw`. The previous build remained intact. Across [seven local Chromium starts](club-start.json), the median from authenticated navigation to four online panels with an enabled add button was 36.2 ms. Fetching 315,890 bytes of Wasm took 0.4 ms. The 2.9 ms until the session request included verification, compilation, initialization and other imports. Compression to 103,014 bytes at gzip level 9 was a size comparison.

The counter and stock app used [generated profiles](kit-cost.json) or [Cargo defaults](kit-default-cost.json). After five edits the caches held 136.5 MB and 296.6 MB respectively. Median builds after edits took 2.541 s and 2.816 s. With a warm cache the single check took 477 ms with the generated profiles and 433 ms with Cargo defaults. We measured sequentially on one machine. These results cannot predict growth in a large project or mobile network delays.

### Does the current npm package behave differently?

We [reran the cost checks](current-costs.json) with the 149,614-byte candidate identified above. The first run overlapped the Debian checks. The second followed VM shutdown. Each row reports a single fresh directory, medians of three warm checks and builds, and the median of seven authenticated starts. Both used cached dependencies on macOS.

| Current Print Club package | First assembly | One case | No change | After edit | Four panels ready |
| --- | ---: | ---: | ---: | ---: | ---: |
| During VM checks | 15.846 s | 547 ms | 1.397 s | 4.397 s | 35.3 ms |
| After VM shutdown | 15.201 s | 558 ms | 1.422 s | 4.064 s | 36.4 ms |

In the second run, the build cache went from 135,909,704 bytes to 143,821,475 after changing scope. Three edits and restoring the original rule left it at 143,821,475. The smaller counter and stock app again used about 136.5 MB with the generated profiles and 296.6 MB with Cargo defaults after five edits. The build time advantage changed direction across runs. The two runs cannot attribute differences to VM load or the package change. They do show why the guide recommends checking one case first and measuring cache growth separately from edit time.

## Reproduce the checks

Follow the [tooling instructions](../../../docs/framework/README.md) in the full development tree. The first command only audits data. Subsequent commands build and run software.

```sh
npm run test:evidence
npm ci --ignore-scripts
./node_modules/.bin/playwright install chromium webkit firefox
npm run test:framework
KKWARI_BROWSERS=chromium,firefox,webkit npm run test:framework:web
KKWARI_BROWSERS=chromium,webkit npm run test:club
KKWARI_CLUB_E2E=1 KKWARI_BROWSERS=chromium,webkit python3 scripts/open-source/test_club_source.py
APP="$(mktemp -d)/app"
node scripts/club/isolated.mjs --output "$APP"
node scripts/club/ui.mjs "$APP" --disconnect
node scripts/club/startup.mjs "$APP"
node scripts/club/measure.mjs
node scripts/framework/measure.mjs
node scripts/framework/measure.mjs --cargo-defaults
```

For the separate macOS Firefox run use `node scripts/client/mac-firefox.mjs --club --app "$APP"`. Repeat once with `--panels` and once with `--together`. For renderer replacement use `node scripts/client/mac-firefox.mjs --club-renderers "$APP"`. Elsewhere use `KKWARI_BROWSERS=firefox node scripts/club/verify.mjs --app "$APP"`. See the [archive instructions](../../../docs/open-source/README.md) for extraction checks.

We rechecked [28 edits and eight pairs](authoring-replay.json) against the final package. Paired changes had disjoint paths. An additional test issued concurrent inputs in one document. [Nine versions from eight panel authors](order-replay.json) also passed. [Primary author times](../../authoring/README.md) came from an earlier research build. The [order trials](../../approval/README.md) preceded the peer metadata change. Replaying submitted code checks its behavior. It cannot measure time spent authoring that code again. The [browser, CLI and MCP comparison](../../../packages/kkwari/test/headless-browser.mjs) covered a public local counter.

The [lab price editor](pricing-lab.json) covers updates, reads and receipts on a separate host. See [how the renderer lost input](../../../docs/research/failures.md).

The [older Folio lab](folio.json) ran separately. The 32 groups produced 210 result rows across Chromium and WebKit and 105 for Firefox. These counts include multiple rows per test. We have not established production authentication, service capacity, long-term maintenance cost, physical-device compatibility, search indexing or readiness for external publication.
