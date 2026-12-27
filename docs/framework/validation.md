# What the installed framework verifies

[한국어](validation.ko.md) · [Guide](README.md) · [Change a policy](booklet.md) · [Folio lab results](../kkwari/review.en.md)

See the [0.3.1 host report](host-validation.md) for sign-in, writes, WebSocket, SSE and the independent Print Club installation.

## Private 0.3.0 candidate · 26 December 2026

The [installation and browser record](../../evidence/framework/verification.json) covers the package at `2ac68e1`. Later guide and test changes kept the same tarball. The record collects selected CLI and browser results, including separate off-screen consumers. The independent [acceptance criteria](../../packages/kkwari/test/acceptance.md) specify the expected decisions.

- **Packaging.** macOS arm64 with Node 26.8.1 and Debian 13 arm64 with Node 24.22.3 produced the same 114,524-byte archive with 92 files and 392,985 uncompressed bytes. SHA-256 was `c23b6e82035ae61b1c979e20290c300544656eb1afbf623242d3606c2100c4f4`. The installed package needed no other npm package and no install hook. It still needs Rust and the crates in its lockfile for development.
- **Authoring.** `context meter --case add` included 1,871 bytes of source across four files. A three-feature consumer added its own booklet planner, changed the binding limit and ran 36 comparisons for six cases plus eight view checks. The old rule failed at `$.steps[1].reject`. Correcting it changed the Wasm bytes and preserved the public TypeScript declarations and wire identity. These are engineering measurements. We have no comparative data on model cost or time to implement a task.
- **Composition.** Chromium 151, WebKit 26.5, installed Firefox 162.0.2 and isolated Playwright Firefox 153 on macOS and Chromium 151 on Debian exercised the installed guides and React, Vue and DOM together. Each app downloaded Wasm once per document. All views detached, another command ran with zero active readers, and all three saw 4 on reattachment. A stale action failed with `STALE_VIEW`.
- **Real HTTP.** Chromium ran the Print bench and Worker failure cases on both systems. While a paper lookup waited, the sheet count could change. A mismatched item cleared the stale quantity. An HTTP 503 required an explicit retry. HTTP 401 retired both tasks. The bundled browser host runs only public reads and local changes. See the separate Folio lab for server writes and push.
- **Portability.** The two app archives rebuilt with identical output on the original Mac after moving and reinstalling. Debian ran the Mac-built Print bench and its own rebuild. The latter produced a 162,649-byte Wasm instead of 163,441 bytes with the same wire identity and behavior under test. The exact cause of the compiler output difference is undetermined. Promote one verified directory as a unit. Do not interchange independently built bindings and Wasm.

## One rule change, two Cargo configurations

Use the full development checkout. Start from a clean shell without Cargo profile overrides. The [measurement program](../../scripts/framework/measure.mjs) installs the same local tarball into a new directory for each run and removes just the generated profile sections for the [Cargo control](../../evidence/framework/cargo.json). The [new-app run](../../evidence/framework/init.json) uses `init` unchanged.

```sh
npm run pack:framework
node scripts/framework/measure.mjs --cargo-defaults
node scripts/framework/measure.mjs
```

|  | Cargo | kkwari init |
| --- | ---: | ---: |
| First focused native check | 7,872 ms | 6,315 ms |
| Unchanged focused check | 575 ms | 529 ms |
| First full build after native checks | 8,447 ms | 7,857 ms |
| Unchanged full build | 782 ms | 792 ms |
| Detect the old rule in a new case | 1,822 ms | 1,274 ms |
| Check the corrected feature | 1,931 ms | 1,858 ms |
| Build after the fix | 2,879 ms | 2,794 ms |
| First Wasm, raw / gzip level 9 | 248,253 / 95,324 B | 163,441 / 61,111 B |
| Cache after the first and last build | 265.1 → 280.9 MiB | 129.9 → 129.9 MiB |

The machine was an Apple M3 Pro with macOS arm64, Node 26.8.1, npm 11.19.0 and Rust 1.93.0. Project targets started empty. Toolchains and dependency sources were available. The first full build followed native checks of both `meter` and `stock`. Repeated unchanged commands show the median of three runs. The policy exercise changed the blocked quantity five times. Each row for a change is a separate median of five operations. Each corrected build ran 30 comparisons. Cache bytes count each inode under `.kkwari` once. The sample was small and the two configurations ran sequentially. The size difference was clear. This experiment does not establish a speed advantage across projects.


## Open the two example apps

First build [Print bench](../../examples/standalone/README.md) and [Shared counter](../../examples/renderers/README.md) in separate folders. In the development checkout with npm dependencies and Playwright Chromium installed, pass each project root to the [startup probe](../../scripts/framework/startup.mjs).

```sh
node scripts/framework/startup.mjs /path/to/print-bench /path/to/shared-counter
```

Times are medians. Wasm resource timing excludes compilation and startup.

| Example | Asset bodies | Wasm | Wasm fetch | Ready | Local click |
| --- | ---: | ---: | ---: | ---: | ---: |
| Print bench | 294,025 B | 163,441 B | 0.85 ms | 52.05 ms | 1.8 ms |
| Shared counter | 556,164 B | 149,837 B | 0.8 ms | 67.35 ms | 1.9 ms |

The [individual trials](../../evidence/framework/startup.json) use 10 fresh Chromium contexts per app at 1280 × 820. Both get uncompressed files from localhost, with caching disabled and Playwright request interception enabled. Each app used 26 GET requests, one Worker and one Wasm download. Ready time starts at navigation and ends two animation frames after the primary controls enable. Local time runs from the click through DOM updates in all visible views. There were zero new requests through two more frames. The stock API and real failure cases run separately under `npm run test:framework:web`.

The shared counter includes both React and Vue in its UI bundle. These local measurements include browser scheduling. They exclude network latency outside loopback, physical mobile devices, production service load and external deployment. WebKit tests do not establish Safari support.
