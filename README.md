# ![kkwari](docs/brand/kkwari.svg)

[한국어](README.ko.md) · [Framework guide](docs/framework/README.md) · [Standalone example](examples/standalone/README.md) · [React · Vue · DOM](examples/renderers/README.md)

**What should a web app tell AI agents and bots about the actions a person sees on screen?**

A web app decides whether you can reset a counter before it draws the Reset button. If that button is the only place the app exposes its decision, a bot has to find the button and inspect its state.

kkwari gives the caller the current values and the actions allowed in that state. A web page turns those actions into controls. Scripts and AI agents can [call a workflow through the CLI or MCP](docs/framework/headless.md). Both interfaces currently support only public workflows that run locally. Each process starts its own session.

In the browser, a Worker runs Rust workflows as WebAssembly. React, Vue and plain HTML can share one running app. The service checks permissions and stores changes.

This also changes the work of a coding agent. An agent should be able to edit a rule in one place and test it with a small example, without opening a browser. Given the same starting state, permissions, inputs and service replies, the workflow should make the same decisions and send the same requests.

[Run a counter from a bot or AI agent](docs/framework/headless.md) · [Browse the guide](docs/site/index.html) · [Connect a service](packages/kkwari/HOST.md) · [Try Print Club](examples/club/README.md) · [Design notes](docs/site/architecture.html)

[Framework](docs/framework/README.md) · [Examples](examples/README.md) · [Architecture](docs/research/architecture.md) · [Research](docs/research/README.md) · [Evidence](evidence/authoring/README.md)

**kkwari 0.4.0 is available as source.** It has not been published to the npm registry. The [MIT license](LICENSE) covers the project’s own code, guides and examples. [Third-party components and media](THIRD_PARTY.md) have separate terms.

Before installing, [build the local tarball](#prepare-the-local-tarball) from this checkout.

## Install in your npm app

On macOS or Linux, install Node.js 24 or later, npm, the current stable Rust toolchain with Cargo and rustup, and a native linker. Cargo may download dependencies on the first check. Go, React and Vue are optional.

Start in an empty directory outside this repository, or skip `npm init -y` if you already have an npm app. Replace `/path/to/kkwari-0.4.0.tgz` with the path to your [local tarball](#prepare-the-local-tarball).

```sh
npm init -y
npm install --save-dev /path/to/kkwari-0.4.0.tgz
./node_modules/.bin/kkwari init
```

If you plan to move the app, keep the reviewed tarball in `vendor/` and install it from `./vendor/kkwari-0.4.0.tgz` so the path stays valid.

`init` creates a Cargo project under `engine/` and leaves `engine/features/` empty. It copies the authoring guide to `engine/AGENTS.md` and leaves existing project instructions in place. Your app owns `engine/Cargo.toml`, `engine/Cargo.lock` and `engine/build.rs`. If `engine/` already exists, `init` stops without changing it.

## Create and check a rule

```sh
./node_modules/.bin/kkwari new meter
./node_modules/.bin/kkwari context meter --case add
./node_modules/.bin/kkwari check meter --brief
rustup target add wasm32-unknown-unknown
./node_modules/.bin/kkwari build
```

Look for `"ok":true`, `"cases":2` and `"viewChecks":1` in the first `check --brief` summary.

Open `engine/features/meter/`. The contract in `contract.json` declares inputs and allowed state changes. The rule lives in `mod.rs`. Use `context` to read the rule alongside one case. `check` compares the results with the expectations in `cases/` and verifies that the visible fields and actions match `views.json`.

In the `add` case, the counter adds 1, resets, then adds 9. The expected total is **9**. At 10,000, adding 1 should return `INVALID_INPUT` and leave the total unchanged. Write down the expected result before changing the rule.

By default, `build` checks that each public workflow has a starting action and a view test that require no extra permissions. For workflows that require sign-in, declare the scope and possible roles in `engine/host.json` and test each role in `views.json`. The service determines which roles a user has.

The [booklet exercise](docs/framework/booklet.md) walks through a policy change. Lower a binder’s capacity from 48 pages to 40, then check that an attempt to bind 41 pages fails and the previous plan stays in place.

## Show the count

`build` checks native Rust and WebAssembly, then writes the browser module and its assets to `dist/kkwari/`. Keep those files together. Save this page as `dist/index.html`. The next build replaces only `dist/kkwari/`.

```html
<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>kkwari counter</title>
<button disabled>+1</button>
<output aria-label="Total">—</output>
<button id="reset" hidden>Reset</button>

<script type="module">
  import { startKkwari } from './kkwari/index.mjs'

  const app = await startKkwari()
  const button = document.querySelector('button')
  const output = document.querySelector('output')
  const reset = document.querySelector('#reset')

  const screen = app.flows.meter.attach()
  screen.watch(meter => {
    const add = meter?.actions.add
    const clear = meter?.actions.clear
    output.value = meter?.row?.meterCount ?? '—'
    reset.hidden = !clear
    reset.onclick = clear ? () => clear().catch(console.error) : null
    button.disabled = !add
    button.onclick = add ? () => add({ amount: 1 }).catch(console.error) : null
  })
</script>
</html>
```

Serve only `dist/` to keep your source and project settings private. With Python 3, run `python3 -m http.server 4173 --bind 127.0.0.1 --directory dist` from the app root. Open [the counter](http://127.0.0.1:4173/). Click **+1** and look for the **Reset** button. Click **+1** again to reach **2**, then **Reset** to return to 0. Change the label to “Clear” and the bot still gets the same action name. Stop the server with `Ctrl+C`.

Start the app once per document. A [workflow reader](docs/framework/flows.md) supplies the current data and available actions together. Use the action that came with the data on screen. A later update can invalidate it. Each receipt describes a single submission. To connect an external store, use `app.flows.meter.getSnapshot()` and `subscribe`.

Call `screen.detach()` whenever you remove this view, including on an in-page route change. It ends the view’s subscriptions and invalidates its saved actions. The SDK handles `pagehide` and `pageshow`. Reserve `app.close()` for permanent shutdown. You’ll need a new document to start again.

## Add an API read

```sh
./node_modules/.bin/kkwari new stock --api
./node_modules/.bin/kkwari check --brief
./node_modules/.bin/kkwari build
```

`check --brief` now covers four cases. The simulated stock service returns **42** units for `ink`. If the reply is malformed, the workflow reports `INVALID_RESPONSE` and clears the old quantity.

**Before reloading the page**, replace the startup line in `dist/index.html`. By default, `stock` uses POST and needs a same-origin path starting with `/`. If you omit that path, `startKkwari()` fails with `INVALID_INPUT` even on a page that only shows the counter.

```js
const app = await startKkwari({ endpoint: '/api/effect' })
```

To look up inventory, send `stock.read` as shown in the [standalone example](examples/standalone/README.md). Your app server must handle the request and check access. A static file server alone can’t answer it.

If you already have a public GET endpoint that returns JSON, map it in `engine/reads.json` and rebuild. Once every public read is mapped and `requiresEndpoint` is `false`, you can omit `endpoint`. The [existing API example](docs/framework/rest.md) keeps the server’s response format.

## Automate the counter without a browser

Run `./node_modules/.bin/kkwari run meter` in your app. The first line of JSON lists the current values and allowed actions. Send `{}` on a line of its own to read them again. To add one, send `{"revision":"<copy from this process>","action":"meter.add","input":{"amount":1}}` on one line, replacing the placeholder with the revision you just read. Look for `meter.clear` in the returned actions.

The [CLI and MCP examples](docs/framework/headless.md) show a complete submission and how to read the next view. Use the browser examples for signed-in sessions and external writes.

The [failure reports](docs/research/failures.md) trace how a screen could show the wrong value after a passing build. The [AI task records](evidence/authoring/README.md) separate the time spent editing from the independent checks.

## AI development time

In a prepared app, the median time for AI agents to change the cover rule was 23.80 s with kkwari and 28.39 s with shared JavaScript. When setup counted, the median rose to 30.99 s with kkwari and 28.44 s with JavaScript. Adding a new workflow also took longer with kkwari. All 28 submissions and [eight additional order panels](evidence/approval/README.md) passed, so the trial showed no difference in error rates.

To [recalculate the costs](docs/research/README.md), run `node experiments/authoring/report.mjs --costs` at the root of this repository or the extracted framework source ZIP.

## Try an order with two users

[Print Club](examples/club/README.md) is a standalone app with four Rust workflows, a small Go service and the same npm package. Open it in two separate browser profiles. Sign in with a different buyer account in each, using the matching code under `codes` in the server terminal.

In the second profile, select **매출** (Sales) on the chart. In the first, order two Blue Garden prints for ₩56,000. Watch the sales chart update in the second window. Try publishing a post and casting a vote. The other window should update without a reload.

Each screen subscribes to the current state and submits an action offered with that state. The engine calculates shipping. If the order reply never arrives, the workflow checks the original request’s outcome before offering another submission. The service checks permissions and saves the order. See the [host guide](packages/kkwari/HOST.md) for request formats and reconnection rules. To test the app from this checkout, install the browser tools and run `npm run test:club`.

The [0.4.0 verification record](evidence/framework/v0.4/README.md) compares the order screen with the Worker’s decisions and the orders stored by Go. The [0.3.1 host validation report](docs/framework/host-validation.md) covers the earlier session host.

## Prepare the local tarball

Run `npm run pack:framework` from a 0.4 checkout, the extracted source candidate or the full development ZIP. Packaging needs Node.js 24 or later and npm. You can skip `npm ci`. Use the absolute path to `dist/framework/kkwari-0.4.0.tgz` in the [install step](#install-in-your-npm-app). To test the package from the development repository, run `npm run test:framework`.

For a source-only review, use [archives from the same commit](docs/open-source/checklist.md). Start with `kkwari-0.4.0-source-candidate.zip`. To try the signed-in order example, extract `kkwari-0.4.0-club-source.zip` alongside it and follow the companion README.

- [Framework guide](docs/framework/README.md) · [Design and comparison with Crux (Korean)](docs/framework/design.ko.md)
- [Folio](docs/kkwari/folio.md) is an optional 0.2 lab demo. It runs separately from your npm app using the repository CLI and its own Go server.
- [External code submissions](CONTRIBUTING.md) are closed. Invited reviewers can send non-sensitive feedback through their invitation channel. See [Security](SECURITY.md) and the [Code of conduct](CODE_OF_CONDUCT.md).
