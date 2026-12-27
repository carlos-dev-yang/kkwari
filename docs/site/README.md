# kkwari site

[한국어](README.ko.md) · [Open the overview](index.html) · [한국어 소개](ko/index.html)

Open either overview directly in your browser. All ten pages work offline. The optional [Print Club](print-club.html#run) example runs on your computer and keeps its data there.

## Compare a seat request on the page and over MCP

Compare the [buttons and available actions](index.html#automation) before and after a review. In the [seat example](architecture.html#booking), review four seats and ask for five. Check that neither client confirms four after the refusal. See `examples/booking/README.md` in the repository for setup.

## Try the counter

Follow the [installation guide](guide.html#requirements) to clone the public repository. Run `npm run pack:framework` at the root and copy `dist/framework/kkwari-0.1.0.tgz` next to a separate app’s `package.json`. The package is not published on npm.

- [Run without a browser](reference.html#tools). `run meter` and `mcp meter` start separate sessions for public workflows that use only local actions.
- [Show the count twice](reference.html#controller). Connect the buttons with `app.flows.meter.attach()`, then [try a saved action after detaching](architecture.html#detach). The second output should keep its value.
- [Check what the user sees](architecture.html#reproduce). Compare the number on the page with the value returned by the engine.
- [Read a stock level](reference.html#reads). Map a GET in `engine/reads.json`. Remove a field from the reply and check that the old value disappears.

## Edit and check the pages

Edit [copy.json](copy.json) for both languages, [source/examples.mjs](source/examples.mjs) for snippets and [render.mjs](render.mjs) for layout. Keep the section IDs aligned so changing languages preserves the current section. Run from the repository root with Node.js 24 or later.

```sh
node docs/site/render.mjs
node docs/site/render.mjs --check
```

To copy only the pages and three assets, run `node docs/site/export.mjs NEW_DIRECTORY`. Choose a new directory under an existing parent.

Check the pages in Chromium and run the examples against a fresh install. The site tests also check links, layout, accessibility and keyboard navigation.

```sh
npm ci
npx playwright install chromium
rustup target add wasm32-unknown-unknown
cargo fetch --locked
npm run test:site
```

The MIT license covers kkwari’s own code, documentation and examples. See the [license scope](architecture.html#license) for images and third-party material.
