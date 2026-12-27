# Shared counter

[한국어](README.ko.md) · [All examples](../README.md)

Try three UIs on the **same controller**. This optional example installs React, React DOM, Vue and esbuild in its own app. A kkwari app only needs the UI libraries it actually uses. The React adapter needs React 18 or later. The Vue adapter needs Vue 3.3 or later in the 3.x line.

## Run it

Start in the development checkout or the full development ZIP. Use macOS or Linux, Node.js 24+, npm, stable Rust, Cargo, a native linker, rustup and Python 3 for a local static server. The optional libraries may need registry access. The framework comes from the local review archive. These commands use a fresh folder. The build writes `dist/index.html`, `dist/style.css` and `dist/app.mjs` next to the generated `dist/kkwari/`.

```sh
npm run pack:framework
TARBALL="$PWD/dist/framework/kkwari-0.4.0.tgz"
APP="$(mktemp -d)"
cp -R examples/renderers/. "$APP/"
cd "$APP"
mkdir vendor
cp "$TARBALL" vendor/
npm install --save-dev ./vendor/kkwari-0.4.0.tgz
npm install react@19.3.1 react-dom@19.3.1 vue@3.5.48
npm install --save-dev esbuild@0.28.2
rustup target add wasm32-unknown-unknown
./node_modules/.bin/kkwari init
./node_modules/.bin/kkwari new meter
./node_modules/.bin/kkwari check meter --brief
npm run build
python3 -m http.server 4173 --bind 127.0.0.1 --directory dist
```

Open [the example](http://127.0.0.1:4173/). Stop the server with Ctrl+C. Keep the app directory if you want to edit it. Run `npm run build` from there after a rule change, or `node build.mjs` for UI-only edits. Reload the page to start a new session.

## Check the result

1. Select **Add one** once in React, Vue and DOM, in order. All three numbers should go from an em dash to **1**, **2**, then **3**. Test keyboard input with Tab and Enter.
2. Choose **Detach views**. The three renderers unmount. The control for clearing the counter also stops watching it.
3. Select **Add one** while detached. The button reads the currently offered action and sends the command without opening a subscription.
4. Select **Reattach views**. Each renderer should immediately show **4**. Select **Clear** to see **0**. These actions make no API requests. The Worker and its state belong to the document.

## Move one existing feature

If the app already owns `engine/`, skip `init` and create only missing features. For an earlier 0.3.1 review build without `app.flows`, save the new archive under a distinct name, install it with `npm install --save-dev ./vendor/kkwari-0.4.0.tgz`, review the lockfile and rebuild. The example's HTML, CSS, build script and Rust feature can stay in place.

1. Keep your page, router and component tree. Pick a value and a command such as the count and **Add one**. Record the initial value, result, refusal and allowed actions in the feature's cases and `views.json` before moving the rule into Rust. Run the focused check. Retire the old reducer and its duplicate validation for this feature.
2. Open the app once in the browser entry point, as in [app.mjs](app.mjs). Create `const reader = app.flows.meter.attach()` for each independently mounted screen. The three renderers and Clear share a reader here because they always mount and unmount together. The standalone button gets its own reader. Other routes can keep their existing state. [build.mjs](build.mjs) bundles only the UI and keeps `./kkwari/index.mjs` external. Serve the complete generated directory beside the bundle, and make sure your UI build preserves it.
3. Keep drafts, focus and formatting in the component. Render `view?.row?.meterCount` and bind the button to the **same view's** `view?.actions.add`. Disable it when that function is absent. Call `add({ amount: 1 })` on click. Read the next count from the subscription. If an old click fails with `STALE_VIEW`, show the latest view and let the user decide whether to try again.
4. When leaving a screen, clean up its subscriptions and call `reader.detach()`. Saved actions from that reader now reject with `STALE_VIEW` even if the count stayed the same. Work already accepted by the engine can finish. Keep the app open for the other screens and call `attach()` again when returning. For an HTTP read and a retry, see [Print bench](../standalone/README.md).

| Existing UI | Subscribe in [views.mjs](views.mjs) | Detach |
| --- | --- | --- |
| React | Call `useKkwari(reader)` from `kkwari/react` in the component. | React removes the subscription on unmount. |
| Vue | Call `useKkwari(reader)` from `kkwari/vue` in `setup`. Read the returned ref's `.value` while rendering. | Vue cleans up when the scope ends. |
| DOM | Use `const stop = reader.watch(render)`. The first call is synchronous. | Call `stop()` and remove old handlers. |

## Test the displayed value

`kkwari build` checks engine results and the fields and actions exposed to the UI. Your own renderer can still display the wrong number. With the server running, open another terminal in the **development checkout** with Playwright Chromium installed and run the [browser check](test/browser.mjs).

```sh
node examples/renderers/test/browser.mjs http://127.0.0.1:4173/
```

In the example copy you can also run `npm install --save-dev playwright`, `./node_modules/.bin/playwright install chromium` and `node test/browser.mjs`. The check opens a fresh page and exercises both the detached button and a direct call while detached, so it reaches **5** before clearing. It also replays an expired DOM click and checks the first numbers after reattachment.

To adapt `expectView(step, read, expected)`, have `read` capture the controller rows and allowed actions together with each screen's text and button state in one browser evaluation. Supply the expected values separately. Different screens can expect different formatting. The check waits up to three seconds for rendering and reports the first differing layer.

**Development checkout only** · `npm run test:framework:web` builds a temporary copy where only the DOM view adds one to the displayed number. The engine build stays unchanged. The browser check must report `React add`, layer `DOM`, expected **1**, displayed **2**, controller **1**. Neither the sample nor the generated SDK is edited.
