# Use kkwari in an existing app

[한국어](README.ko.md) · [First counter](../../README.md) · [Examples](../../examples/README.md) · [Documentation](../README.md)

In the [seat example](../../examples/booking/README.md), people use a form and an AI agent reads the current values and available actions directly. Both use the same Rust rules. To **run** an existing public local workflow, see [CLI and MCP](headless.md). To **change** a workflow, see [the coding agent guide](#ask-a-coding-agent-to-change-a-workflow).

The 0.1.0 package includes the CLI, contract compiler, Rust engine and browser Worker. Write the rules and UI in your app. Local workflows such as the counter need only static files in a browser. To use your own API, add a public HTTP read or connect sign-in, writes and live updates using the [host protocol](../../packages/kkwari/HOST.md). [Print Club](../../examples/club/README.md) includes a Go service you can run locally.

## Install once

Use macOS or Linux with Node.js 24+, npm, stable Rust, Cargo, a native linker and rustup. At the root of the [cloned repository](../../README.md#try-a-counter-from-source), run `npm run pack:framework` to create `dist/framework/kkwari-0.1.0.tgz`. This step needs no `npm ci`. See the [package file list](../../scripts/framework/files.txt) for the included sources.

Run these commands in a separate app with a `package.json`. Replace the file path on the first line. To keep `npm ci` working when you move the app, put the package under `vendor/` and use a relative file path.

```sh
npm install --save-dev /path/to/kkwari-0.1.0.tgz
./node_modules/.bin/kkwari init
./node_modules/.bin/kkwari new meter
./node_modules/.bin/kkwari context meter --case add
./node_modules/.bin/kkwari check meter --brief
rustup target add wasm32-unknown-unknown
./node_modules/.bin/kkwari build --brief
```

Each replay of a case on one engine counts as one run. The starter reports 2 cases, 2 native runs and 1 view check. The final build checks native Rust and Wasm for 4 runs and 2 view checks. The first Rust compilation can download dependencies. Repeated checks reuse Cargo output under `.kkwari/target`. Only `build` requires the Wasm target. It writes static assets and declaration files to `dist/kkwari/`. The [first counter](../../README.md#show-the-count) provides a complete HTML page that consumes them.

## Keep ownership clear

| Path in the consuming project | What to do with it |
| --- | --- |
| `engine/Cargo.toml`, `engine/compiler/Cargo.toml`, `engine/Cargo.lock` and `engine/build.rs` | Commit them. They form an app-owned Cargo workspace and point at the installed Rust sources. |
| `engine/reads.json` | Map the URL and fields of an [existing public GET endpoint](rest.md). Use the session host for signed-in reads. |
| `engine/host.json` | Optional session and transport settings. Check them in with the workflows they configure. Never include credentials. |
| `engine/features/<id>/` | Commit business code, contract, expected results and local fixtures together. |
| `engine/published/<id>.json` | Optionally pin a reviewed contract. The compiler compares the new public interface with the pinned file. |
| Your HTML, components and server | Keep them in your usual directories. Use the generated browser entry, never a relative import into the framework checkout. |
| `node_modules/`, `.kkwari/`, `engine/target/` and `dist/kkwari/` | Add these generated paths to your ignore rules. The CLI leaves the app's existing ignore file alone. |

`init` refuses an existing `engine/` and never edits a parent workspace. Preserve the Rust library and binary target identities, compiler dependency, focus feature and build-script call. Tune profiles in the app's `engine/Cargo.toml` and keep project settings in Cargo configuration. If you change dependencies, update and review the app lockfile. The CLI uses locked builds. Arbitrary workspace hoisting, Plug'n'Play, global CLI installs and symlink layouts are outside this version's installation contract.

A native Rust host can use the generated library via `kkwari-engine = { path = "../engine" }` in its own dependencies if it lives beside `engine/`. It still needs the npm-installed Rust sources during compilation. See the [native consumer test](../../packages/kkwari/test/cargo.test.mjs). A plain Cargo build invokes the compiler. Use `kkwari check` and `kkwari build` for the independent scenarios and browser checks.

If a member of an existing Cargo workspace depends on the app engine, add `"engine"` to the parent workspace’s `exclude` array. Keep existing members and exclusions. With sibling `host/` and `engine/` directories at the app root, for instance, the parent `[workspace]` contains `members = ["host"]` and `exclude = ["engine"]`. The engine uses its own workspace and lockfile.

### Keep checks reproducible

New workspaces set `debug = 0` and `incremental = false` for development and `opt-level = "s"`, `strip = "symbols"` for release. This reduces the space used by a small app. To debug with symbols or use incremental compilation, edit your own profiles in `engine/Cargo.toml`. Measure a representative change before applying these settings to a large project.

The CLI checks the selected workflow, shared rules and resolved local Cargo dependencies by content. It checks again before accepting the result. This covers edits with the same timestamp and file size. An arbitrary file read by a custom build script or procedural macro can still fall outside this set. Use trusted Rust dependencies and declare their inputs.

## Change one rule

Try the [booklet exercise](booklet.md) to bring a workflow into a fresh npm app. Make the old 48-page policy fail, change it to 40 pages and verify the result without a screen.

1. Start with `context <id> --case <name>` for an existing case. This works even when compilation fails. Use `context <id>` to list cases before adding a new one. For a new workflow, first run `new meter` or `new stock --api` for a read. Check `files` for helpers missing from `sources`, such as `fixture.mjs`. Use `--view` only to narrow the output to the contract, selected case and view assertions.
2. Derive inputs, expected phases, outputs, allowed actions and external requests from the requirements. Write them in `cases/*.json`. Before editing the implementation, run `check <id> --case <name>` and verify that the first difference matches the intended change. Keep the case for the next check.
3. Declare types, scopes, phases, requests, visible columns and omissions in `contract.json`. Implement the generated `Handler` in `mod.rs`. The engine validates inputs and transitions. The host performs I/O. A linked feature can expose pure rules through `rules.rs` and a declared `imports` entry.
4. In `views.json` assert the fields and actions for each supported role. Public features need an example with no grants. For signed-in features, cover the grants, first read and input configured in `engine/host.json`. Use a separate `fixture.json` for a table-driven read, as in `new stock --api`.
5. Rerun the case, then check the workflow and the whole app. A single case skips minimum coverage checks. A focused workflow check cannot detect name collisions with other workflows.

```sh
./node_modules/.bin/kkwari check meter --case add --brief
./node_modules/.bin/kkwari check meter --brief
./node_modules/.bin/kkwari check --brief
./node_modules/.bin/kkwari build --brief
```

Each workflow needs at least two internal cases. Include a step with `reject` or a top-level `expect.code`. Cover each accepted command, output, external request and lost write reply as described in the [authoring guide](../../packages/kkwari/AGENTS.md). For separate acceptance cases use `check --against ./acceptance` or `build --against ./acceptance`. Supply a nonempty directory of JSON scenarios. These supplement the internal cases. Never copy actual results into independent expectations.

`new meter` starts at contract version 1. You can run the example without managing versions. To track changes to an interface your app publishes, save a reviewed copy of `engine/features/meter/contract.json` in `engine/published/meter.json`. Changes to the checked interface then require a higher version. Descriptions and fixture settings are excluded. Review baseline changes separately.

A full check or build reports `MISSING_PUBLISHED_MODULE` if an approved workflow disappears. To retire it, review the removal of the corresponding baseline alongside the workflow. A focused check still builds just the selected module.

### Ask a coding agent to change a workflow

After `init`, point the agent to the app's `engine/AGENTS.md`. The [package guide](../../packages/kkwari/README.md#change-a-rule-with-a-coding-agent) includes a sample request to lower the counter limit. Specify what users can do before and after refusal, what should stay private and how to verify a write. Ask for the first failing check, the files changed, the final checks and any gaps. If you change a screen, compare the rendered values and controls with independent expectations in a real browser.

### Workflow results and display checks

| Scenario | Expected behavior |
| --- | --- |
| Input outside the schema | Validation stops before execution. Test the invalid input separately through the public CLI for local actions or the browser for hosted ones. |
| Refusal without a state change | Use step `reject` with `NOT_ALLOWED` for an unavailable action or `INVALID_INPUT` for an input that breaks a rule. Check what remains unchanged. |
| Business refusal changes phase | The [seat rule](../../examples/booking/seats/mod.rs) returns `Ok(Change::to(Phase::SeatDeclined).error(Problem::Unavailable))`. Omit step `reject`. Check `expect.code` (`UNAVAILABLE`), `expect.phases`, the reason and `expect.actions` in the [case](../../examples/booking/seats/cases/capacity.json). Check visible `fields` and `actions` in [`views.json`](../../examples/booking/seats/views.json). |
| Service failure | Set `faults.malformed` or `faults.offline` to `true` on the step. Omit `reject`. Check the error in `expect.code`. A step's `expect` compares the entire result. The final `expect` compares the keys you specify. |
| Lost write reply | Use `faults.drop` on the write. In `expect.requests`, assert a single write followed by an automatic lookup with the same reference. |

Use the filename without `.json` for both `--case` and the `case` field in `views.json`. For `cases/reject.json`, use `reject` even when its `name` is “invalid reply”. When checking `expect.requests`, list every request in order with `action`, `input` and `afterMs`.

Starting with the first accepted command, the checker also runs each remaining step through the bound controller and compares phase changes and external requests. If the workflow succeeds but a view cannot execute it, inspect the step reported by `PROJECTION_MISMATCH`. This structural pass uses no grants for public scope and the module’s full grant set for other scopes.

Write separate role expectations in `views.json`. A focused case can pass with `viewChecks: 0` when it has no matching view entry. For example, this entry checks the columns available to a voter.

```json
{"case":"read","step":1,"scope":"review","grants":["audience","voter"],
 "fields":["sequence","turn","round","open","timed","remaining","total","leaders","choice","works"],
 "groups":[{"name":"works","fields":["sku","title","votes","percent","leader","canCast"]}],
 "actions":["gallery.read","gallery.cast"]}
```

In the [Print Club voting examples](../../examples/club/tests/gallery/views.json), an audience member without the voter grant cannot see `choice` or `works[].canCast`. Specifying `groups` checks ordered group and column metadata even for an empty list, plus each item's keys. An empty `groups: []` forbids groups. Omitting the property retains the top-level check. For a column that can be missing in some rows, include it in `fields` and add e.g. `"optional":["tag"]` at that level. The descriptor stays visible and the absent property is omitted in those rows.

## Use a controller

Open one app per document. Give each replaceable screen an [attached workflow reader](flows.md). Every reader shares the same underlying controller. From `dist/main.mjs` after adding `stock --api` and rebuilding, a renderer can bind a stock read to an initially disabled button and an output element.

```js
import { startKkwari } from './kkwari/index.mjs'

const app = await startKkwari({ endpoint: '/api/effect' })
const screen = app.flows.stock.attach()
screen.watch(stock => {
  const button = document.querySelector('button')
  const row = stock?.row
  document.querySelector('output').value = String(row?.available ?? '—')
  const read = stock?.actions.read
  button.disabled = !read
  button.onclick = read
    ? () => read({ itemId: 'ink' }).catch(console.error)
    : null
})
```

Call `screen.detach()` on removal. This also retires actions previously issued to the screen. A task that should outlive that screen can use `app.flows.stock` or the shared `app.controller`. These are the lower-level options for the same application.

| Need | Use |
| --- | --- |
| Current immutable state | `controller.getSnapshot()`. A task can be absent during cleanup. |
| Current state followed by updates | `controller.watch(render)`. The callback is synchronous. Call the returned `stop()` when detaching. |
| One value in a component | Create `controller.select(state => state.meter?.rows[0]?.meterCount)` once. Pass the reader to `useKkwari` from `kkwari/react` or `kkwari/vue`. Vue returns a readonly ref. Install React 18+ or Vue 3.3+ (3.x) in the app when using the corresponding adapter. |
| A delayed display calculation | `reader.watchLatest(prepare, render)`. Use the supplied abort signal. The latest calculation can clear a superseded value. |
| An async stream of current states | `reader.changes()`. A slow reader can skip intermediate snapshots. Maintain a separate event history when every event matters. |
| The outcome of one submission | `await controller.send(offer, input)`. Use an offer from the displayed frame. Read the current state for display. A completed submission can already be older than the screen. |

Calling only the unsubscribe function leaves shared actions valid. `app.close()` permanently shuts down the document owner. An ordinary navigation closes it. The browser may instead freeze a page in its back-forward cache. A restored document resumes its original owner. A reload creates a new document. The SDK has no durable client state.

## Connect a real service

If a public JSON GET already exists, follow [Map an inventory API](rest.md). The anonymous, same-origin route belongs in `engine/reads.json`. Unmapped public reads use the POST path described below.

`new stock --api` adds a request and response contract. The browser posts JSON to the same-origin absolute path given in `endpoint`. The worker sends `{"action":"stock.read","input":{"itemId":"ink"}}`. The example server returns `{"kind":"fact","api":1,"data":{"itemId":"ink","available":42}}`. The local fixture is used only during verification. The worker enforces a five-second request deadline and rejects redirects. A 401 or 403 retires every task. The server must authorize access and validate any changes it accepts.

Serve the generated directory as one version under HTTPS or localhost. Use JavaScript module MIME types for `.mjs` and `application/wasm` for Wasm. Keep both the Worker and its assets on the same origin. A restrictive Content Security Policy must permit the Worker, Wasm execution and the intended service. Serve only public outputs. The browser can inspect downloaded code. Never put secrets in Wasm. Check the [sample HTTP server](../../examples/standalone/server.mjs) for local routing and MIME types.

A package version can cover several application builds. Keep a complete `dist/kkwari/` from one build in its own path, including `binding.mjs` and `engine.wasm`. When a Worker reports `INCOMPATIBLE` at startup, check for mixed files in the deployment and caches. Restore a matching set and reload the document.

## Connect a signed-in workflow

1. Have your service sign the user in and issue a same-origin session cookie. Keep the login form in the app. Never pass a role or credential to `startKkwari`.
2. Add `engine/host.json` and rebuild. The [protocol guide](../../packages/kkwari/HOST.md) shows the file, session, effects, live messages and failure cases. For a working server see [Print Club](../../examples/club/server).
3. Inspect `requiresEndpoint` from `build --brief`. Pass `endpoint` only when `requiresEndpoint` is true. Local workflows, mapped GET requests and configured sessions can start with `startKkwari()`. Passing an unused endpoint raises `INVALID_INPUT`. A mixed app uses the same controller for both.
4. Subscribe to `app.connection` when a module declares `follow`. The value describes the channel. Use the current actions for availability and the receipt for one submission. Mark values as last seen both during a reconnect and when a failed read reports `delayed`. On revocation, clear any separate drafts before starting a new session in a fresh document.

## Use a process or agent

Use `./node_modules/.bin/kkwari run meter` for JSON lines or `./node_modules/.bin/kkwari mcp meter` for MCP over stdio. Both require a public workflow with local actions only. Each process has its own state and does not inherit the browser session. The [headless examples](headless.md) show how to obtain the current actions and revision. After a refusal, read again and check the user's intent before acting. An available action may still apply to a previous value.

Each client, including a direct MCP client, must check user consent before substituting a value or confirming it. The public local examples do not authenticate users or place orders.

## Automate verification

```js
import { check, build } from 'kkwari'

const focused = await check({ feature: 'meter', case: 'add', brief: true })
const result = focused.ok ? await build({ brief: true }) : focused
if (!result.ok) {
  console.error(result.error)
  process.exitCode = 1
}
```

The Node API accepts a `project` path. It runs the same verifier in an isolated process. A verification failure returns `ok: false`. Invalid API options or a process failure can reject the promise. CLI failures return exit code 1 with JSON diagnostics. A failed build leaves earlier output in place. Publish only after success. Inspect [the declared API](../../packages/kkwari/api.d.mts) and [the acceptance cases](../../packages/kkwari/test/acceptance.md).

| Diagnostic | Next check |
| --- | --- |
| `PROJECT_EXISTS`, `OUTPUT_CONFLICT` | Preserve the existing files. Move hand-written code outside the generated paths. |
| `PROJECT_BUSY` | Wait for the active command. Check the PID in `.kkwari/run.lock` before removing a stale lock. |
| `SOURCE_CHANGED` | Save the edit and rerun the command against the finished files. |
| `CACHE_CONFLICT` | The cache path is occupied or `.kkwari/target` lacks a valid Cargo `CACHEDIR.TAG`. Inspect the reported path, move its contents aside and retry. |
| `ENGINE_VERSION_MISMATCH` | Match the package versions in `engine/Cargo.toml` and `engine/compiler/Cargo.toml` to the installed CLI. Run `cargo update --manifest-path engine/Cargo.toml -p kkwari-engine -p kkwari-compiler` from the app root and rebuild. |
| `INPUT_TRACKING_REQUIRED` | Compare `engine/build.rs` with the output of `init` in a scratch project using the same package. Restore the `KKWARI_APP_INPUTS` directives, keep your custom steps and remove any overrides of that variable in Cargo configuration. |
| `AMBIENT_INPUT`, `RULE_BOUNDARY` | Move I/O into a host effect. Use declared shared rules. These checks do not sandbox untrusted Rust. |
| `CASE_MISMATCH`, `VIEW_MISMATCH` | Inspect the first difference, independent examples and contract. Do not copy the actual value into the test. |
| `NO_PUBLIC_ENTRY`, `MISSING_PUBLIC_VIEW` | For a public workflow check the entry and its independent view assertions. For a signed-in workflow declare its role and entry in [the host configuration](../../packages/kkwari/HOST.md) and test its expected view. |
| `STALE_VIEW`, `DUPLICATE_OWNER` | Obtain an offer from the current view. Share the existing document owner. |

## Maintain the framework

At the repository root, run `rustup target add wasm32-unknown-unknown` once. Then run `npm run check` to check the source, Rust workspace and installed package. The Rust checks use rustfmt and Clippy. To focus on installation and native Rust integration, use `npm run test:framework`.

For the full suite, install Go. Set up the browser tools with `npm ci` and `./node_modules/.bin/playwright install chromium`. Then run `npm run verify`. It runs `check` plus the web, guide site and Print Club checks. To run individual suites, choose a command below.

| Command | What it checks |
| --- | --- |
| `npm run test:framework:web` | TypeScript, code in the guides, React, Vue, DOM, Worker and local APIs |
| `npm run test:site` | Static guide pages and runnable code examples |
| `npm run test:framework:existing` (optional, separate from `verify`) | An existing app's lockfile and three views. Requires npm's cache of React, Vue and esbuild from the [shared counter](../../examples/renderers/README.md) |
| `npm run test:club` | Session changes, saved orders and WebSocket and SSE recovery with the local Go service |

After installing Firefox and WebKit, set `KKWARI_BROWSERS=chromium,firefox,webkit` to run selected web and Print Club checks across all three browsers.
