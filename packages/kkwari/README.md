# kkwari

[한국어](README.ko.md) · [Authenticated host protocol](HOST.md)

With kkwari, people use your web UI and agents read the current values, available actions and input schemas directly. Both follow the same Rust rules. After adding one to a counter, a person sees a Reset button. An agent finds `meter.clear` without having to locate or interpret a button.

- To **run a public local workflow**, use [MCP for an AI agent or JSON Lines for a script](#run-the-counter-from-a-script-or-an-ai-agent).
- To **change the rules**, give a [coding agent](#change-a-rule-with-a-coding-agent) the requirements and the app's `engine/AGENTS.md`.

Use the default Worker for local state and public HTTP reads. Declare `engine/host.json` to add signed-in workflows, server writes, WebSocket commands or SSE notifications. Supply a service that speaks the [host protocol](HOST.md). Login and data storage belong to your application.

Build the local npm package with `npm run pack:framework` from the repository root. The package has no install scripts or required npm dependencies. See `LICENSE` for the MIT terms.

## First workflow

In an existing npm project, run `npm install --save-dev /path/to/kkwari-0.1.0.tgz`. Use Node.js 24+, npm, stable Rust with Cargo, a native linker and `rustup target add wasm32-unknown-unknown`. Only the browser build requires the Wasm target. Cargo needs access to the dependencies in its lockfile on the first build.

To move the project, keep the package under `vendor/` and install with `npm install --save-dev ./vendor/kkwari-0.1.0.tgz`. For a clean `npm ci`, preserve that path and the bytes pinned by the npm lockfile.

```sh
./node_modules/.bin/kkwari init
./node_modules/.bin/kkwari new meter
./node_modules/.bin/kkwari context meter --case add
./node_modules/.bin/kkwari check meter --brief
./node_modules/.bin/kkwari build
```

`init` creates an app-owned Cargo project in `engine/` with an empty `engine/features/` directory. It stops if `engine/` already exists. `new meter` adds the first feature.

Edit `engine/features/meter/contract.json`, `mod.rs`, `cases/` and `views.json` together. Add a failing case first. The focused check compares both cases on native Rust. The final build compares each case on native Rust and Wasm, for four runs. Exit status 1 means the command failed. Check the JSON diagnostic before using any earlier output.

## Attach an existing page

Serve only `dist/` from one origin over HTTPS or localhost. The server must support JavaScript modules and `application/wasm`. Save this page as `dist/index.html`.

```html
<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>kkwari counter</title>
<button disabled>+1</button>
<output aria-label="Total">—</output>
<button id="reset" hidden>Reset</button>
<script type="module" src="./main.mjs"></script>
</html>
```

Save the following as `dist/main.mjs`. Open the page and click **+1**. The count should be 1 and a **Reset** button should appear.

```js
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
```

Open one app per page. Call `screen.detach()` when removing this screen. Its subscriptions end and saved actions expire together. Other screens and writes already admitted keep running. A watcher may combine intermediate values. The receipt from a call belongs only to its submission.

## Run the counter from a script or an AI agent

Start `./node_modules/.bin/kkwari run meter`. Find `meter.add` in the first response’s `actions` and copy its `revision`. Replace `REVISION` below with that value and send the message on one line.

`{"revision":"REVISION","action":"meter.add","input":{"amount":1}}`

Look for 1 in `rows[0].meterCount` and `meter.clear` in `actions`. Send `{}` to read the current state again.

For an AI agent, set the MCP client’s working directory to the app. Launch `./node_modules/.bin/kkwari` with arguments `["mcp","meter"]`. Over stdio, call `view_get` and read `result.structuredContent`. Select a current action, follow its `inputSchema` and pass the message above to `view_send` using the revision from this session.

An input can fit the schema and still exceed the allowed total. On `INVALID_INPUT` or `STALE_VIEW`, read again and reassess the request. Never automatically resubmit it or confirm a previous value just because an action remains available.

Each process starts a fresh session. Neither tool inherits data or permissions from a browser tab. Both support public workflows with no external calls. Run only trusted projects.

## Change a rule with a coding agent

`init` copies the [authoring guide](AGENTS.md) to `engine/AGENTS.md`. This sample request for the starter counter specifies the value to preserve after a refusal and the actions that should remain available.

> Read `engine/AGENTS.md` and start with `./node_modules/.bin/kkwari context meter --case reject`. Lower the total limit to 100. Keep the input range. At 99, adding 2 must leave 99 and both actions available. Adding 1 must then reach 100 and leave only Clear. Write the expectations first and show where the old rule fails. Update the rule and its description. Rerun that case, check the workflow and the whole app, then build. Report any checks you could not run.

## Read from an existing public API

Run `./node_modules/.bin/kkwari new stock --api`. Suppose `GET /warehouse/available.json?sku=ink` already returns `{"paper":{"id":"ink","qty":42}}`. Save this as `engine/reads.json`.

```json
{
  "version": 1,
  "routes": [{
    "module": "stock",
    "action": "stock.read",
    "path": "/warehouse/available.json",
    "query": {"itemId":"sku"},
    "reply": {"itemId":"paper.id","available":"paper.qty"}
  }]
}
```

Run `./node_modules/.bin/kkwari check stock --brief` and rebuild. This app can still use `startKkwari()`. Send the current `stock.read` offer with `{ itemId: 'ink' }`. The Worker encodes the request and selects the named response fields. Rust checks the raw JSON and the typed reply before the workflow accepts it. The CLI uses a separate fixture, so also test your actual service.

Only public reads with no grant can use this map. Set a fixed same-origin path. Map every Rust request field to a distinct query name and each reply field to a separate JSON object path. Public GET sends no cookies and rejects redirects. Never send secrets in a URL. A 401 or 403 ends the application.

## Next steps

- Without a GET map, rebuild and open the stock example with `startKkwari({ endpoint: '/api/effect' })`. The Worker posts `{"action":"stock.read","input":{"itemId":"ink"}}`. A successful reply can be `{"kind":"fact","api":1,"data":{"itemId":"ink","available":42}}`. Your server must authenticate protected requests, authorize actions and validate all writes.
- Modules outside the host declaration use public scope without additional grants. When `build --brief` reports `requiresEndpoint: true`, pass the public lookup endpoint even if other modules use the authenticated host. Do not place sensitive data or secrets in the client. Never serve the project root.
- Use `import { check, build } from 'kkwari'` in a Node build script. `await check({ feature: 'meter' })` and `await build()` return an object with `ok`. Check this flag. Invalid arguments and process errors reject.
- Adapters are optional. Install React 18+ separately for `kkwari/react` or Vue 3.3+ (3.x) for `kkwari/vue`. With a bundler, pass a stable reader such as `screen` to the adapter’s `useKkwari`.

Commit your own `engine/` sources, Cargo and npm lockfiles. Exclude `.kkwari/`, `engine/target/` and `dist/kkwari/`. Run the installed CLI in the directory containing the local `node_modules/kkwari`. The Rust app resolves its compiler and runtime through that directory. Install the package again after cloning.
