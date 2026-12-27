# ![kkwari](docs/brand/kkwari.svg)

[한국어](README.ko.md) · [Framework guide](docs/framework/README.md) · [Examples](examples/README.md) · [Documentation](docs/README.md)

**With kkwari, people use a web interface and AI agents get tools they can read and call directly.** Write the workflow rules once in Rust for both interfaces.

Try the same request in the [seat booking example](examples/booking/README.md). “Please confirm two seats.”

| Interface | How to review and confirm two seats |
| --- | --- |
| Web page | Enter the quantity, click **Review**, check that two seats are under review and click **Confirm**. |
| AI agent | Use MCP's `view_get` to read current values, available actions and input schemas. Call `seats.review` through `view_send`. Send `seats.confirm` only if the review matches the request. |
| Automation script | Start the CLI with `run seats` and send the same actions as JSON, one per line. |

The agent doesn't need to know button labels or panel positions. If you change a request from four seats to five, the [room policy](examples/booking/seats/mod.rs) refuses the change. Four seats remain under review. The example page and MCP client both stop before applying the new approval to the old quantity.

The browser runs the rules as WebAssembly in a Worker. In 0.1.0 the CLI and MCP each open a separate session for public workflows with no external calls. The seats stay in memory. [Print Club](examples/club/README.md) includes an optional local Go service for sign-in, orders and live updates.

[Compare the two interfaces](examples/booking/README.md) · [Run a workflow with an agent](docs/framework/headless.md) · [Ask an agent to implement a change](docs/framework/README.md#ask-a-coding-agent-to-change-a-workflow)

## Try a counter from source

Use macOS or Linux with Node.js 24+, npm, stable Rust, Cargo, rustup and a native linker. Cargo may download dependencies on the first check.

Clone the repository once. If you already have it, start at the repository root.

```sh
git clone https://github.com/carlos-dev-yang/kkwari.git
cd kkwari
```

Build the local npm package and install it in a temporary app. This uses the [CLI and SDK](packages/kkwari/README.md) from this checkout. The examples stay in the repository.

```sh
npm run pack:framework
APP="$(mktemp -d)/counter"
mkdir -p "$APP/vendor"
cp dist/framework/kkwari-0.1.0.tgz "$APP/vendor/"
cd "$APP"
npm init -y
npm install --save-dev --offline --ignore-scripts --no-audit ./vendor/kkwari-0.1.0.tgz
./node_modules/.bin/kkwari init
./node_modules/.bin/kkwari new meter
./node_modules/.bin/kkwari context meter --case add
./node_modules/.bin/kkwari check meter --brief
```

Look for `"ok":true`, `"cases":2` and `"viewChecks":1`. The [add case](scripts/template/cases/add.json) adds 1 twice and checks for **2**, resets, then adds 9 and checks the final total of **9**. To use an existing app, follow the [installation guide](docs/framework/README.md#install-once). `init` stops if `engine/` already exists.

Open `engine/features/meter/` in the temporary app. `contract.json` declares inputs and transitions. `mod.rs` implements the rule. `context` reads them alongside the selected case. `check` compares the result with `cases/` and the visible fields and actions with `views.json`.

## Run without a browser

Stay in the temporary app. Run `./node_modules/.bin/kkwari run meter`. Copy the `revision` from the first line into the JSON below and send it to the running process.

```json
{"revision":"REVISION","action":"meter.add","input":{"amount":1}}
```

The response shows **1** in `rows[0].meterCount` and now offers `meter.clear`. Send `{}` to read the current view. End the session with `Ctrl+D`. [CLI and MCP examples](docs/framework/headless.md) show how a script can use the same rules.

## Show the count

Build the browser version from the temporary app. It opens a fresh session.

```sh
rustup target add wasm32-unknown-unknown
./node_modules/.bin/kkwari build
```

Save this page as `dist/index.html` alongside the generated `dist/kkwari/` directory.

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

Serve only `dist/`. With Python 3, run this from the app root.

```sh
python3 -m http.server 4173 --bind 127.0.0.1 --directory dist
```

Open [the counter](http://127.0.0.1:4173/). Click **+1** twice to reach **2**, then **Reset** to return to 0. Stop the server with `Ctrl+C`.

Open the app once per document. Call `screen.detach()` when removing a view. Its saved actions expire and other views keep running. See [how to attach a screen](docs/framework/flows.md) or [try the same counter in React, Vue and the DOM](examples/renderers/README.md).

## Explore the repository

- [Change a rule and verify it](docs/framework/booklet.md) with a failing case before editing Rust.
- [Connect an existing API](docs/framework/rest.md) or use the [host protocol](packages/kkwari/HOST.md) for authenticated workflows.
- [Check the installation](docs/framework/README.md#maintain-the-framework) from the repository root with `npm run test:framework`.

kkwari 0.1.0 is distributed from this repository. [MIT license](LICENSE) · [Third-party components and media](THIRD_PARTY.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)
