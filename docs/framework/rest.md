# Use an existing public JSON API

[한국어](rest.ko.md) · [Framework guide](README.md) · [Paper inventory app](../../examples/rest/)

The paper catalog already answers a GET request. It reports 50 sheets on hand and 8 on hold. The [stock workflow](../../examples/rest/stock/mod.rs) checks the title and quantities, then publishes 42 available sheets. A component sends the title and renders the result. The server keeps its current paths and response format.

## Run the example outside the repository

Use the [installation prerequisites](README.md#install-once). In a full development checkout, run `npm run pack:framework` to create the local archive. If you already have the archive, set `ARCHIVE` below to its absolute path. Run the following from the source directory that contains `examples/rest`. Only the disposable copy is changed.

```sh
ARCHIVE="$PWD/dist/framework/kkwari-0.4.0.tgz"
APP="$(mktemp -d)/paper-inventory"
cp -R examples/rest "$APP"
mkdir -p "$APP/vendor"
cp "$ARCHIVE" "$APP/vendor/"
cd "$APP"
npm install --save-dev --offline --ignore-scripts --no-audit ./vendor/kkwari-0.4.0.tgz
./node_modules/.bin/kkwari init
mv stock engine/features/
mv reads.json engine/
./node_modules/.bin/kkwari context stock --case read
npm run check
rustup target add wasm32-unknown-unknown
npm run build
npm start
```

Open the printed localhost address. Check the first paper, Vellum and Kraft in turn. Expect **42 sheets**, **0 sheets** and a warning about inconsistent stock. Kraft has 5 sheets on hand and 6 on hold. Its previous quote must disappear. Examine the network requests to see the single encoded `q` value even when the title contains `+`, `&` or `#`.

`npm run check` uses three cases and nine native comparisons without a browser or service. The build runs 18 native and Wasm comparisons. Both use the [workflow fixture](../../examples/rest/stock/fixture.json). Neither contacts the [actual catalog](../../examples/rest/catalog.mjs). The browser verifies the HTTP connection.

## Map the transport

Create `engine/reads.json` alongside the app's Cargo manifest. This is the complete [example map](../../examples/rest/reads.json).

```json
{
  "version": 1,
  "routes": [{
    "module": "stock",
    "action": "inventory.lookup",
    "path": "/catalog/paper.json",
    "query": {"term":"q", "includeHeld":"include_held", "limit":"limit"},
    "reply": {"title":"item.name", "onHand":"item.on_hand", "held":"item.on_hold"}
  }]
}
```

A request for Vellum sends `GET /catalog/paper.json?include_held=true&limit=1&q=Vellum`. The service sends its own JSON.

```json
{"item":{"name":"Vellum","on_hand":7,"on_hold":7},"warehouse":"Seoul"}
```

| Setting | What the CLI checks |
| --- | --- |
| `module` and `action` | A public `read` requiring no grant, owned by this module. Each action has one route. A namespace may differ from the module name. Modules in `engine/host.json` use the session protocol. |
| `path` | A fixed same-origin path starting with `/`, at most 256 ASCII characters. Use nonempty segments of letters, digits, `_` or `-`. Dots may separate words as in `paper.json`. A single trailing slash is preserved. No parameters in the path, percent escapes, query, fragment, credentials or callbacks. |
| `query` | Map **every Rust request field** to a distinct query name. Each name has 1–64 ASCII letters, digits, underscores or hyphens. Use `{}` for no fields. Rust chooses the request values. Omitted optional values stay absent. The Worker URL-encodes each scalar once. |
| `reply` | Map each top-level Rust reply field to a distinct, non-overlapping JSON object path. Use dot-separated keys with the same alphabet and length as query names. Use `"$"` for the whole body when the reply has a single field. Nested values, including arrays, must match their declared type. |

See the [contract](../../examples/rest/stock/contract.json). A component supplies only `{ title: 'Vellum' }`. Rust produces `term`, `includeHeld` and `limit`. A typo such as `query.title` instead of `query.term` fails `kkwari check stock --brief` before examples run. Full checks and builds check all mapped modules. The CLI can check the local contract and map. A real HTTP test is needed to catch a typo on the server side of a mapping.

Rust decodes the original UTF-8 JSON before the Worker selects fields. Duplicate keys, fractional number syntax and unsafe integers fail even in unused fields. Unselected properties such as `warehouse` are dropped. The selected values go through the usual Rust reply validation, including required fields and ranges. A missing optional value and explicit `null` remain distinct. Keep business calculations, comparisons and rejection decisions in `mod.rs`.

## Choose the connection

- With all public reads mapped, use `startKkwari()` as in the [example screen](../../examples/rest/app.mjs). The compiler fixes the routes. The screen cannot override them.
- If `build --brief` returns `requiresEndpoint: true`, pass `startKkwari({ endpoint: '/api/effect' })`. Unmapped public reads keep using the original JSON POST endpoint. Mapped reads still use GET.
- For signed-in modules, use `engine/host.json`. A public GET sends no cookies, session header or referrer, even in the same application. Use only side-effect-free public endpoints and non-sensitive query values. URLs can appear in logs.

The Worker accepts HTTP 200 JSON within 120 KiB and waits up to five seconds for the request. It refuses redirects. HTTP 401 or 403 closes all workflows. Other unsuccessful responses produce `TRANSPORT`. Invalid successful responses produce `INVALID_RESPONSE`. The workflow decides what to offer next. Ship the complete generated directory together after changing a route, even if the Wasm digest stays the same.

In the full development checkout, `npm run test:framework` checks invalid maps and publication safety. After installing the browser prerequisites, `npm run test:framework:web` also checks the real page and a separate HTTP peer with GET, POST and a session running together. Use `KKWARI_BROWSERS=chromium,firefox,webkit npm run test:framework:web` to run the REST checks across all three Playwright engines.
