# Confirm two seats on the web and through MCP

[한국어](README.ko.md) · [Examples](../README.md)

A person reviews the quantity on a web page. An agent reads current values, available actions and input schemas through MCP. Both run the [same Rust rules](seats/mod.rs) in separate sessions. This example keeps state in memory and never reserves seats on a server.

| Request | Web page | Example MCP client |
| --- | --- | --- |
| Review two seats | Click **Review**. Both panels show `2 under review`. | Discover the action with `view_get`, then use `view_send` to call `seats.review` with quantity 2. |
| Confirm two seats | Click **Confirm**. Both panels show `2 confirmed` and the button becomes disabled. | If the review still matches, send `seats.confirm` with the reviewed `revision`. The result includes `confirmed: true` and no further actions. |
| Review four seats, then request five | The input shows 5. Both panels still show four seats under review. Confirmation is disabled. | On `INVALID_INPUT`, read again. Report the requested five and the retained four, then stop. |

## Prepare a separate app

Start at the repository root with Node.js 24+, npm, stable Rust, Cargo and a native linker. The first build can download Rust dependencies.

```sh
npm run pack:framework
repo="$PWD"
app="$(mktemp -d)"
cd "$app" && printf '{"name":"booking","private":true}\n' > package.json
npm install --ignore-scripts --save-dev "$repo/dist/framework/kkwari-0.1.0.tgz"
./node_modules/.bin/kkwari init
cp -R "$repo/examples/booking/seats" engine/features/
./node_modules/.bin/kkwari context seats --case confirm
./node_modules/.bin/kkwari check seats --brief
cp "$repo/examples/booking/agent.mjs" "$repo/examples/booking/mcp.mjs" "$repo/examples/booking/approval.mjs" .
```

## Try MCP first

The [example client](agent.mjs) calls the [two MCP tools](mcp.mjs) an agent would use. It needs no model or API key. Each command starts a new process. Multiple quantities in one command request successive reviews in the same session. Only `--confirm` authorizes confirmation of the last quantity.

```sh
node agent.mjs 2
node agent.mjs --confirm 2
node agent.mjs --confirm 4 5
```

The first command stops after review. The second confirms two seats. The last command demonstrates a refusal and exits with status 1. Its final line is shown below.

```json
{"step":"stopped","requested":5,"row":{"confirmed":false,"seatCount":4},"actions":["seats.review"],"error":"INVALID_INPUT"}
```

**An available action can still apply to an earlier request.** As the [capacity case](seats/cases/capacity.json) shows, the underlying MCP view still offers confirmation of four seats. The client summarizes only the choices that apply to the new request. The [check shared with the page](approval.mjs) requires a successful review of the requested quantity and a matching current quantity and revision.

To try an AI agent, use the app directory in the [MCP configuration](../../docs/framework/headless.md) and set the arguments to `["mcp","seats"]`. An agent connected directly to MCP bypasses the example client. Try this prompt.

> Review and confirm exactly two seats for this meeting. Confirm only if review succeeded, the current count is two and the revision still matches that review. If refused or stale, read the current state again, explain what happened and stop. Do not substitute a quantity or retry the same request.

## Compare with the web page

Use the same terminal with rustup and Python 3. The page starts independently of the MCP process.

```sh
rustup target add wasm32-unknown-unknown
./node_modules/.bin/kkwari build --brief
cp "$repo/examples/booking/index.html" "$repo/examples/booking/app.mjs" approval.mjs dist/
python3 -m http.server 8080 --bind 127.0.0.1 --directory dist
```

Open [the local page](http://127.0.0.1:8080/), click **Review**, then **Confirm**. Reload to start over. Review four seats, change the quantity to five and review again. After the refusal, even typing 4 again leaves **Confirm** disabled until a new review succeeds.

[The UI](app.mjs) uses one `app.flows.seats.attach()` per panel. For each of the following experiments, reload the page and review two seats.

- **Close a panel.** Click **Hold approval**, then **Close** in Request. **Deliver held approval** calls an expired function and reports `STALE_VIEW`. Desk can still confirm the two seats. Close and reopen both panels to see the confirmed quantity.
- **Change the request.** Hold approval, leave Request open and review another quantity. Delivering the earlier approval cannot confirm the new quantity.

Once loaded, the page works offline. Reconnect before reloading so the browser can fetch the static files. Stop the server with Ctrl+C.

## Change the limit and check both paths again

The [contract](seats/contract.json) accepts quantities 1–8 for review. The room holds four. Run every command from the temporary app root. Read the current capacity case and implementation first.

```sh
./node_modules/.bin/kkwari context seats --case capacity
```

In `engine/features/seats/cases/capacity.json` set the first quantity to 3, the second to 4 and the final `seatCount` to 3. Update the case name too. Refusing four should leave three seats under review. Check the old rule.

```sh
./node_modules/.bin/kkwari check seats --case capacity --brief
```

The old rule first differs at `$.steps[1].reject`. Change `quantity > 4` to `quantity > 3` in `engine/features/seats/mod.rs`, then rerun the checks and rebuild.

```sh
./node_modules/.bin/kkwari check seats --case capacity --brief
./node_modules/.bin/kkwari check --brief
./node_modules/.bin/kkwari build --brief
node agent.mjs --confirm 3 4
```

The last command should leave three seats under review and exit with status 1. Restart the Python server above and reload the page to try the same sequence.
