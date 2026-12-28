# Run a public workflow from a process or an agent

[한국어](headless.ko.md) · [Install kkwari](README.md) · [Browser host](../../packages/kkwari/HOST.md)

Try the [seat booking exercise](../../examples/booking/README.md) to compare a web page and MCP handling the same request. This guide covers running an existing workflow. To delegate a code change, use the [coding guide](README.md#ask-a-coding-agent-to-change-a-workflow).

## Before an agent confirms a request

1. Read the available actions and their input schemas with `view_get`. The schema may allow 1–8 while the room holds four.
2. Discard any previous approval on a new request. If the user explicitly requested confirmation and this review succeeded, compare both the reviewed and current quantities with the request. Confirm only if the current `revision` matches the review in this session and `seats.confirm` is available.
3. Requesting five after reviewing four returns `UNAVAILABLE` with reason `CAPACITY_EXCEEDED`. Four remain unconfirmed, the revision changes and only `seats.review` is available. Confirmation returns `STALE_VIEW` with the previous revision and `NOT_ALLOWED` with the revision from a fresh read.
4. For an exact request, read again after a refusal and stop. Only if the user accepts the room’s capacity may you review that quantity once, after checking that the refusal and current view agree on `capacity`. Stop if the limit is missing or inconsistent. Never repeat the same request.
5. Quantities 0 and 9 fail input validation with `OUT_OF_RANGE`. Never reuse approval even if the revision and confirmation action stay unchanged. On an input error or `STALE_VIEW`, read again and stop.

The [example client](../../examples/booking/agent.mjs) implements these checks. A client connected directly to MCP must implement its own checks.

## Learn the protocol with a counter

`kkwari run meter` and `kkwari mcp meter` each start a fresh native Rust instance of the same feature used by the browser Worker. Keep the process open across calls. The first add can make `meter.clear` available. The next caller must read that change from the returned view. No UI, HTTP server or Wasm target is needed for either command.

## Choose a workflow

Start in an npm app that [installed kkwari](README.md). For a new app, run the first two commands once. For an existing counter, start with `check`.

```sh
./node_modules/.bin/kkwari init
./node_modules/.bin/kkwari new meter
./node_modules/.bin/kkwari check meter --brief
```

Both commands take just a feature name. They compile and check that feature, including its independently written view examples, before opening a fresh public session. The project lock is released before the session starts. Other checks can run while the session is open. Restart the client to load edited rules. Closing stdin ends the session and discards its state.

- Startup checks `engine/host.json` first. A feature assigned to a host rejects startup with `HEADLESS_HOSTED`. Other features in the app may use a host.
- In all other features you run this way, every command must be local. Any API read or write rejects startup with `HEADLESS_EXTERNAL`, even if its action is private. No service fixture is imported for the rejected feature.
- The selected feature needs a public entry and an anonymous view example. The caller cannot supply a role, grants, initial state, endpoint or fixture.
- Only run trusted projects. Starting either command builds and executes application code and may download Cargo dependencies on the first build. Review projects and their build scripts before enabling an agent. Give the agent access only to the configured command and feature. Other development commands such as `context` and `check` expose source and diagnostics.

## Use JSON lines

Run `./node_modules/.bin/kkwari run meter`. Read one initial view, then send one JSON object per line. Send `{}` to read the current view. To add three, take the exact `revision` and one `action` from that view's `actions`. Supply an `input` object matching its `inputSchema`, including `{}` for a command with no input.

```json
{"revision":"<copy from this process>","action":"meter.add","input":{"amount":3}}
```

Save this example as `count.mjs` in the app and run `node count.mjs`. It prints `3`.

```js
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'

const child = spawn('./node_modules/.bin/kkwari', ['run', 'meter'], {
  stdio: ['pipe', 'pipe', 'inherit'],
})
const closed = once(child, 'close')
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
async function read() {
  const { done, value } = await lines.next()
  if (done) throw Error('The counter stopped')
  const view = JSON.parse(value)
  if (view.error || view.code) throw Error(view.error?.code ?? view.code)
  return view
}
try {
  const view = await read()
  const { action } = view.actions.find(item => item.action === 'meter.add')
  child.stdin.write(JSON.stringify({ revision: view.revision, action, input: { amount: 3 } }) + '\n')
  console.log((await read()).rows[0].meterCount)
} finally {
  child.stdin.end()
}
const [status] = await closed
if (status !== 0) throw Error('Counter failed')
```

The process returns one view or `{"error":{"code":"…","path":"…"}}` per line. A diagnostic path is optional and limited to public field names. If any line was rejected or a view carries a business error code, `run` exits with status 1 at EOF. You can still read and correct the state during the session.

## Configure an MCP client

Use the installed executable's absolute path, the app root as the working directory and `["mcp","meter"]` as the arguments. For a client that accepts process settings with `cwd`, the settings for one server look like this.

```json
{
  "command": "/path/to/app/node_modules/.bin/kkwari",
  "args": ["mcp", "meter"],
  "cwd": "/path/to/app"
}
```

The server uses [MCP 2025-11-25 over stdio](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports). The client sends `initialize` with its protocol version, capabilities and client name and version, then `notifications/initialized`. Use a [fresh integer or string ID](https://modelcontextprotocol.io/specification/2025-11-25/basic#requests) for every request. Reusing an ID rejects the request even with a valid view revision. The server supports `ping` and the two [tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) returned by `tools/list`. See the [initialization sequence](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle).

To try the protocol by hand, start `./node_modules/.bin/kkwari mcp meter` and paste these four lines. Expect three replies. Only the notification has no response.

```jsonl
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"example","version":"1"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"view_get","arguments":{}}}
```

| `tools/call` name | `arguments` | Result |
| --- | --- | --- |
| `view_get` | `{}` or omitted | Current public view |
| `view_send` | `revision`, `action` and `input` as above | View after a local change, or a rejection |

Read `result.structuredContent`. The text item contains the same JSON. A rejected submission or a business error sets `isError`. A malformed RPC request or unknown tool produces a protocol error. Up to 256 tool calls are accepted per one-second window per process. A further call returns `RATE_LIMITED` without executing the action. Tool errors do not set the MCP process exit status.

For long sessions, count up from 1. The server tracks this sequence in constant space and can store up to 65,536 other IDs with a combined string length of 1,048,576 UTF-16 code units. On `-32003`, start a fresh session.

## Read the result

`rows`, `columns` and `actions` come from the same controller as the browser. The visible fields and actions can change after each accepted submission. Treat `revision` as opaque and specific to one instance. If you receive `STALE_VIEW`, read again and reconsider the action. Never replay an earlier intent automatically. An error inside a returned view (`code`) may describe an actual transition. Read its new revision and actions.

The counter offers Add only while the total is below 10,000.

| Current total | What you can try | Expected result |
| --- | --- | --- |
| 9,999 | Add 2 | `INVALID_INPUT`. The action is available but this amount exceeds the limit. The total and revision stay the same. |
| 9,999 | Add 1 | The total reaches 10,000. Only `meter.clear` remains. |
| 10,000 | Send `meter.add` by name with the current revision | `NOT_ALLOWED`. Add is absent from the current view. |
| 10,000 | Clear | The total returns to 0 and Add is available again. |

Both protocols use UTF-8, one JSON value per line, at most 65,536 input bytes per line and 32 levels of nesting. Rust rejects duplicate keys, decimal or exponent notation, negative zero and integers outside the safe JSON range. It checks field types without form conversion. A rejected numeric field such as an amount of 1.5 still gets a tool error with the same request ID. Invalid bytes, oversized lines or ambiguous IDs produce a protocol error without an ID. On startup failure the process exits with status 1, leaves stdout empty and writes only an error code as JSON to stderr. Run `./node_modules/.bin/kkwari check meter --brief` locally for details.

For an action offered by the current view, the browser, CLI and MCP identify a rejected JSON field with the same `code` and `path`. For example, omitting `amount` yields `MISSING_FIELD`, sending `1.5` yields `INVALID_TYPE`, and sending `0` or `10001` yields `OUT_OF_RANGE`. Each points to `$.input.amount`. The action does not run and the revision stays valid. CLI and MCP redact paths containing unadvertised names.

## Verify from the repository root

```sh
npm run pack:framework
node --test packages/kkwari/test/headless.test.mjs
node packages/kkwari/test/headless-browser.mjs
```

The browser test also needs [the web test prerequisites](README.md#maintain-the-framework). It installs the package in an external npm app, builds the browser module, and compares Chromium, JSON lines and MCP with independent expected rows, columns and actions. The test adds 3, then 9,996, and checks the boundary cases above. Only the native clients submit Add by name at the limit. Session revisions differ. A privileged command, a restricted column and an omitted value must all remain absent.
