# Connect a signed-in workflow

[한국어](HOST.ko.md) · [First workflow](README.md)

The kkwari 0.1.0 host runs in a browser Worker. Local workflows such as the counter need no API. If your app needs sign-in or shared data, add the following routes to your own service. Your app controls login and storage. The separate Print Club example includes a Go server you can run locally to try four workflows.

## Choose which features to connect

Start with one module. Create `engine/host.json` next to your generated Cargo manifest. A manual HTTP workflow needs only `version`, `session`, `effects` and a module with `scope` and `grants`. Add an initial read when data should be ready at startup. Add streams only for features that need external updates.

The following file describes the full Print Club example. The module names and actions refer to compiled contracts in that application.

```json
{
  "version": 1,
  "session": "/api/session",
  "effects": "/api/effects",
  "socket": "/api/socket",
  "events": "/api/events",
  "modules": {
    "market": {"scope":"review","grants":["customer"],"open":"market.read","refresh":"market.read","follow":"ws"},
    "social": {"scope":"review","grants":["member"],"open":"social.read","refresh":"social.read","follow":"sse"},
    "pulse": {"scope":"review","grants":["observer"],"open":"pulse.read","input":{"minutes":1},"refresh":"pulse.tick","follow":"sse"},
    "gallery": {
      "scope":"review","grants":["audience","voter","curator"],
      "open":"gallery.read","refresh":"gallery.read","follow":"ws","via":"ws"
    }
  }
}
```

| Field | Meaning |
| --- | --- |
| `session`, `effects` | Paths on the page's origin. Start with a slash. Each segment uses letters A–Z, a–z, digits, underscores or hyphens. Limit the path to 256 characters. No query, fragment or redirection. |
| `scope`, `grants` | `review` or `propose` and the set of roles the build can accept. Only the service can assign a subset to a session. |
| `open`, `input` | Optional first read permitted from `blank` and its command input. Rust computes the request. Omit the input for an empty command. |
| `follow`, `refresh` | Use `ws` or `sse` with the matching top-level path. Each followed workflow exposes a positive integer `sequence` and offers the refresh read immediately after opening. Refresh takes an empty command. Rust can derive request fields from current state. |
| `via` | Omit for HTTP commands. Set `"ws"` with `follow: "ws"` to carry commands and replies on the socket. SSE only carries notifications. |

Declare grants, actions, effects and the visible columns in each workflow's `contract.json`. In `views.json` assert the visible fields and offered actions for each role. Include a success case for the configured first read, its input and the controls available immediately afterward. Run the focused check while editing. Run the full check and build before shipping.

```sh
./node_modules/.bin/kkwari check market --brief
./node_modules/.bin/kkwari check --brief
./node_modules/.bin/kkwari build --brief
```

`hosted` lists the configured modules. Undeclared modules stay in public scope. If `requiresEndpoint` is true, supply the public read endpoint to `startKkwari({endpoint: '/public/lookup'})`, including in a mixed app. Without a host declaration the original local and public entry works unchanged. An invalid host stops the build. Look at the error code, file and field path such as `$.modules.pulse.refresh`.

## Bind one browser session

1. Serve the page and generated `dist/kkwari/` browser assets together on HTTPS or localhost. Keep the directory layout and MIME types. Deploy one immutable build at a time. The page and Worker compare the build identity and the Worker checks the Wasm bytes. A mismatch fails with `INCOMPATIBLE`. Build consistency does not establish user authority.
2. Finish your normal same-origin sign-in before starting the Worker. Keep credentials out of client sources and URLs. The service should protect its session cookie and validate the origin, current session, role, resource version and amount on every write.
3. The Worker reads `GET /api/session`. Return only the fields below, with exactly the configured module names. Each role list is unique and within the declared limit. Use 1–64 ASCII letters, digits, underscores or hyphens for `actor` and `id`. The ID binds one browser start to a service session. The service must verify the cookie independently.

```json
{
  "protocol":"kkwari.session/1",
  "id":"sample-session-4",
  "actor":"mina",
  "permissions":{
    "market":["customer"],
    "social":["member"],
    "pulse":["observer"],
    "gallery":["audience","voter"]
  }
}
```

A required entry failing authorization ends the group. Keep the actor and permission set stable within a session. The Worker checks them again on reconnection. Service denials (401/403 or a revoked stream) retire every controller in this app. Clear drafts and show the login page. A successful sign-in or account switch should load a new document.

For the example above, place `<output></output><button disabled>Review</button>` on a page that loads this sibling module. Opening the app twice in the same document fails. Keep the owner while changing renderers.

```js
import { startKkwari } from './kkwari/index.mjs'

const app = await startKkwari({ lang: 'en' })
const screen = app.flows.market.attach()
screen.watch(market => {
  document.querySelector('output').value = market?.row?.totalKrw ?? ''
  const review = market?.actions.review
  const button = document.querySelector('button')
  button.disabled = !review
  button.onclick = review ? () => review().catch(console.error) : null
})
```

- `app.actor` is the public name from the same Worker session as the controls. Read it from the owner when rendering. It becomes `undefined` at teardown.
- For followed workflows, `app.connection` is a read-only reader with `watch`, `subscribe` and `getSnapshot`. Each followed module reports `online` while the channel is ready, `reconnecting` during a disconnect or `delayed` if a refresh failed and the Worker is retrying. Show the last received values with a warning in the latter two states. An open channel does not confirm an order. Determine availability from the current actions and inspect the receipt for each submission. Both the live and initial connection snapshots become `undefined` on teardown.
- A watch immediately receives a snapshot and may skip short-lived intermediate states. Calling an action returns the receipt for that submission. Another observation may already be newer. Paint from the watch, use `app.controller.isCurrent(receipt)` when appropriate, and check both rejected promises and `receipt.code`. Call `screen.detach()` on unmount and `app.close()` only when leaving the app.

## Implement the service

**HTTP.** The Worker posts `application/json` with `X-Kkwari-Session` for hosted effects. Use the declared response schema. JSON types and object keys matter. The engine checks the observation before updating the visible state. An explicit HTTP read and an automatic read use the same envelope.

```json
{"action":"pulse.tick","input":{"minutes":5}}
```

On success return HTTP 200 with `{"kind":"fact","api":1,"data":…}` where the entire `data` value conforms to the declared reply. A stock conflict can return 409 with `{"kind":"failure","code":"STALE_RESOURCE"}`. Never put a successful observation on a failed HTTP status. Keep response bodies within 120 KiB. Requests have a five-second deadline.

**Notifications.** The Worker opens one connection per declared transport. WebSocket uses a same-origin text channel. Verify the browser origin and cookie, then the first message `{"type":"hello","id":"sample-session-4"}`. SSE uses a streaming GET with the session header. Flush `text/event-stream` after each event. The supported SSE subset is UTF-8 `data:` lines, comments and blank-line delimiters. Use the ready map for recovery instead of relying on event IDs.

The first frame declares the current revisions for exactly that transport's modules. The two following examples show the socket and SSE streams separately.

```text
{"type":"ready","revisions":{"market":1,"gallery":1}}
{"type":"change","module":"market","revision":2}
{"type":"ping"}
```

```text
data: {"type":"ready","revisions":{"social":1,"pulse":1}}

data: {"type":"change","module":"social","revision":2}

data: {"type":"ping"}

```

Send monotonic revisions in the range 1 through 4,294,967,295. A change prompts a validated read. Skip duplicate or older notifications. Under continuous load an intermediate verified observation can advance the display while writes remain unavailable. There is no event journal or atomic snapshot across modules. Send a JSON ping within 15 seconds of inactivity. Reauthorize on reconnect and report the current revisions even when no further changes are expected. End revoked streams with `{"type":"end","code":"FORBIDDEN"}` or `EXPIRED`. Use small frames below 128 KiB including framing.

**Socket commands.** Match the request ID exactly once in a `response` frame. The following illustrates a read and a failure. A successful `response` contains the same fact object as HTTP.

```text
{"type":"request","id":"00000000-0000-4000-8000-000000000001","action":"gallery.read","input":{}}
{"type":"response","id":"00000000-0000-4000-8000-000000000001","response":{"kind":"failure","code":"UNAVAILABLE"}}
```

**Ambiguous writes.** Use a separate, stable operation reference for every logical change. Atomically store it with the result. Repeated matching requests return the original outcome. Reject reuse with another payload. A connection reset can produce more than one HTTP attempt for one browser call. The workflow decides whether to issue a separate receipt lookup on a lost reply. Permit a declared recovery read on the HTTP route when the socket is unavailable. Do not generate a second write to discover whether the first succeeded.

### When a lookup overtakes the write

In Print Club, a `404 NOT_FOUND` on `status` or `audit` means **no record at the time of the lookup**. The original request may still arrive. On a miss or malformed reply, keep the original reference and draft. Offer only the recovery action, even after reattaching a panel.

- If the write commits first, return its receipt on lookup. Stored receipts survive a restart.
- The example server starts a grace period on the first miss. On a subsequent lookup at least five seconds later, if still absent, it closes the reference under the same lock as the write. Only when the write can no longer commit may a lookup return `409 STALE_RESOURCE`. Reject a late original write too. The user may submit again after refreshing the data. A browser timeout alone cannot establish failure.
- Workflows using this protocol use `Problem::write_uncertain()` for direct write errors and `Problem::receipt_pending()` for lookup errors. Adapt a backend that uses 409 for a different purpose before applying the convention. Revocation ends access without confirming a save.

These routes define the signed-in application protocol. Adapt different payloads for these modules at the service boundary. For a separate public GET, declare `engine/reads.json` as shown in the [package guide](README.md). The Worker omits cookies and the session header for that request. It accepts no arbitrary scripts, plug-in URLs or runtime role overrides. Run your own service and browser integration tests alongside `kkwari check`.

Further reading includes [HTTP retries](https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2.2), [WebSocket](https://websockets.spec.whatwg.org/), [SSE](https://html.spec.whatwg.org/multipage/server-sent-events.html) and [session management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).
