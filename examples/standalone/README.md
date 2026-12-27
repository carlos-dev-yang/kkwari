# Print bench

[한국어](README.ko.md)

Run this optional example in its **own npm project**. The installed framework starts with no features or screens. This directory supplies a print counter, a second view of the same counter and a small stock service. The two Rust workflows come from the installed CLI.

**Already have a built copy?** Keep `index.html`, `style.css`, `app.mjs`, `server.mjs`, `package.json` and the entire `dist/kkwari/` directory together. Run `node server.mjs` with Node.js 24+ and open the printed local URL. You can try the app without installing npm packages or Rust.

## Start from an empty directory

Use macOS or Linux, Node.js 24+, npm, rustup, stable Rust with Cargo and a native linker. Cargo may download dependencies on the first build. You need a local, private review copy of `kkwari-0.4.0.tgz`. From the development checkout root, `npm run pack:framework` creates it in `dist/framework/`. The sample is separate from the tarball.

From the development checkout, set the absolute path to the tarball and copy **only** this directory to a new location. If someone has already copied it for you, set `TARBALL` and start the next block from the copy beside [package.json](package.json).

```sh
TARBALL="/absolute/path/to/kkwari-0.4.0.tgz"
APP="$(mktemp -d)"
cp -R examples/standalone/. "$APP/"
cd "$APP"
```

Run these commands once in the copy. You need no Go, React, Vue, bundler or browser test packages.

```sh
npm install --save-dev "$TARBALL" --offline --no-audit
rustup target add wasm32-unknown-unknown
./node_modules/.bin/kkwari init
./node_modules/.bin/kkwari new meter
./node_modules/.bin/kkwari new stock --api
./node_modules/.bin/kkwari context meter --case add
./node_modules/.bin/kkwari check meter --brief
./node_modules/.bin/kkwari check --brief
./node_modules/.bin/kkwari build
npm start
```

Open the printed loopback URL. Stop with Ctrl+C. The server reads assets at startup. After changing Rust, run the checks and build again, then restart the server. After a screen edit, just restart the server.

## If the app does not open

- **Print bench needs meter.add and stock.read at startup.** This demo checks for these two offers once. Compare `engine/features/` with the two `new` commands above. Add only missing features. If you ran `new stock` without `--api`, it created another counter. Try the steps in a fresh copy to preserve your work.
- **Could not start Print bench.** Restore the entire `dist/kkwari/` directory from a single build, including the modules and Wasm, then restart the server. Copying only `index.mjs` leaves its imports missing.

You can choose other names for your own app. For example, `new tally` generates `tallyCount`, `tally.add` and `tally.clear`. Update the startup check, reader name and row field in [app.mjs](app.mjs) together. If you rename `stock`, also update `stock.read` in [server.mjs](server.mjs). See `dist/kkwari/index.d.mts` for the names in your build.

## Try the two workflows

| Action | Expected result |
| --- | --- |
| Try adding `1.0000000000000001` before the first whole sheet. | Rust reports `INVALID_FORMAT`. The dash means no count has been recorded yet. |
| Enter 24 in **Sheets to add**, press Enter, switch to **Slip**, then **Add one sheet**. | The slip first shows 24. Both views now show 25 when selected. No stock request was sent. |
| Switch to **Counter**, add 10000, then **Clear**. | The engine refuses the addition with `INVALID_INPUT`, leaving 25. Clear returns the count to 0. |
| Check **Black ink**, then **Paper · slow**. Add sheets or switch views while waiting. | Ink shows 42. The paper check takes two seconds. The counter stays usable and paper shows 120 on arrival. |
| Check **Mislabelled box**. | The service sends a valid fact about ink. Rust reports `INVALID_RESPONSE`. No previous quantity remains in the stock result. |
| Select **Tape · fails once**, check it and choose **Retry** after the failure. | The first tape request per server process returns HTTP 503. One manual retry shows 8. |
| Select **Private tray · ends session** and check it last. | HTTP 401 clears the counter, material, input and actions. Reload to begin another local session. |

Use Tab to move between controls and Enter or Space to activate buttons. The server uses synthetic data, has no login and listens only on `127.0.0.1`. A reload starts a new counter. Nothing is persisted.

## Follow a change

1. After `init`, you own `engine/Cargo.toml`, `engine/Cargo.lock` and `engine/build.rs`. The two `new` commands add independent directories under `engine/features/`. Read the cases and `contract.json` beside each `mod.rs`. The stock checks use the generated fixture.
2. [app.mjs](app.mjs) calls `startKkwari` from `./dist/kkwari/index.mjs` once per document. Each counter or slip uses a fresh reader from `app.flows.meter.attach()`. The stock panel keeps its own reader from `app.flows.stock.attach()`. Each handler calls an action from the same view that supplied its `row`. The counter submits the original digits as `FormData` so Rust can reject a fractional entry before rounding. When switching screens, `watchScreen` stops the session-end observer before calling `reader.detach()`. Saved actions then reject with `STALE_VIEW`. An addition already in progress can still finish on the other screen. Let the SDK handle page navigation. Calling `app.close()` ends the app permanently.
3. The Worker sends `POST /api/effect` to [server.mjs](server.mjs). For `{"action":"stock.read","input":{"itemId":"ink"}}`, the server returns `{"kind":"fact","api":1,"data":{"itemId":"ink","available":42}}`. Try changing 42 in the server and restarting it. The browser uses your new value. The fixture stays unchanged.

## Reuse your existing form

Keep the form, its labels and keyboard behavior. In [app.mjs](app.mjs), `show` switches only the counter subscription. It passes `frame.actions.add` and a function that reads the current form to `bind`. Remove the old click handler and local total calculation together. Keep the form values as entered, and display `frame.row?.meterCount` on each update. An empty row shows a dash. A cleared count shows zero.

Use `frame.busy` for the progress indicator and the presence of `frame.actions.read` for the ability to submit. An HTTP response belongs to the stock workflow. The counter can still change while that request is pending. When the reader delivers `undefined`, remove old handlers, values and drafts. For a staged move to React or Vue, see [Shared counter](../renderers/README.md).

## Verify the example

In the copy, `node --test test/server.mjs` checks the HTTP boundary with Node alone. Use the original sample data for this check.

For the browser test, return to the **development checkout** with its Playwright Chromium installed. If you started with a copy, set `APP` to its absolute path. The test starts its own loopback server.

```sh
node examples/standalone/test/browser.mjs "$APP"
```

Append `--prebuilt` for a built copy with the installed app's `package.json` and no `node_modules/` or `.kkwari/`. To check startup errors, run `node examples/standalone/test/startup.mjs /path/to/meter-only/dist/kkwari` with the output of a separate build containing only `meter`. The test uses temporary copies to check the wrong feature set and missing files.
