# kkwari site

[한국어](README.ko.md)

A Reset button tells a person when the counter can be cleared. How does a bot find out? Add one with the [Node.js script](reference.html#bot) or an [MCP tool](reference.html#mcp) and look for `meter.clear` in the reply. All ten pages, including the [overview](index.html) and [한국어 소개](ko/index.html), work offline.

The MIT license covers kkwari’s own code, documentation and examples. Third-party material and images have separate terms. **Build kkwari 0.4.0 from the public repository.** The package is not published on npm. Keep review exports that contain downloadable packages private.

For the [counter](guide.html#show), use the local package or run `npm run pack:framework` at the root of the full 0.4.0 source tree. Copy `dist/framework/kkwari-0.4.0.tgz` next to the separate app’s `package.json`. Then try one of these checks.

- [Try the counter without a browser](reference.html#tools). `run meter` and `mcp meter` open separate sessions for public workflows that only use local actions.
- [Show the count twice](reference.html#controller). Connect the buttons with `app.flows.meter.attach()`, then [try a saved action after detaching](architecture.html#detach). The second output should keep its value.
- [Read a stock level](reference.html#reads). Map an anonymous GET in `engine/reads.json`, then remove a field from the reply and check that the old value disappears.

| English | 한국어 | Purpose |
| --- | --- | --- |
| [Overview](index.html) | [개요](ko/index.html) | How a bot finds available actions and how to install the package |
| [Design](architecture.html) | [설계](ko/architecture.html) | Design decisions, reproducible failures and the limits of the AI coding trial |
| [Guide](guide.html) | [시작하기](ko/guide.html) | Empty npm app through to a browser counter |
| [Reference](reference.html) | [참조](ko/reference.html) | CLI, local tools, Rust rules, workflow readers, shared controller and hosts |
| [Print Club](print-club.html) | [Print Club](ko/print-club.html) | An order, a feed, live reports and a vote in a separate app |

## Edit the wording

Use [copy.json](copy.json) for both languages. For example, change `index.en.heading` for the English headline (one array entry per line) or `index.ko.lead` for the Korean introduction. Each code example has a `copy` label for its button and a `copied` message that confirms what the reader copied.

| What to edit | Key |
| --- | --- |
| Navigation, clipboard errors, downloads and sample UI labels | `common.en` or `common.ko` |
| Introduction and counter table | `index` |
| Installation and first app | `guide` |
| Scripts, MCP, browser and server APIs | `reference` |
| Sample service | `print-club` |
| Design decisions, [display error](architecture.html#reproduce) and AI coding trials | `architecture` |

Run these commands from the repository root with Node.js 24 or later. No package installation is required.

```sh
node docs/site/render.mjs
node docs/site/render.mjs --check
```

The first command updates the HTML. The second reports any page that differs from its source. Open the [overview](index.html), switch languages and commit the updated pages with `copy.json`.

## Make a private review directory

From the repository root, use Node.js 24+ and choose a **new** directory under an existing parent. No npm installation is needed to export. This example serves only the exported files.

```sh
OUT="$(mktemp -d)/site"
node docs/site/export.mjs "$OUT"
python3 -m http.server 4173 --bind 127.0.0.1 --directory "$OUT"
```

Open `http://127.0.0.1:4173/` or `http://127.0.0.1:4173/ko/`. Stop the server with Ctrl+C. You can also move the directory intact onto a private static host or under a URL prefix. The pages use relative links. Serve `.css`, `.js` and `.webp` with their regular MIME types. Keep access controls on the host. The page metadata only asks search engines to skip this preview.

By default the exporter copies exactly ten HTML files and three assets. To offer actual local downloads, use either or both options with **trusted** files from the same integration build. The commands below assume your two files are in the current directory. The exporter uses `tar` to read package metadata and `unzip` for the optional app.

```sh
OUT="$(mktemp -d)/site"
node docs/site/export.mjs "$OUT" --package ./kkwari-0.4.0.tgz --club ./print-club.zip
```

- `--package` adds `downloads/kkwari-0.4.0.tgz` on both overviews and guides. Use the local private npm package named `kkwari` at version `0.4.0`.
- `--club` adds `downloads/print-club.zip` on both Print Club pages. Use a single source app with `package.json`, `package-lock.json`, `setup.mjs`, `host.json`, `workflows/`, `server/`, `web/` and `vendor/kkwari-0.4.0.tgz`. A containing folder is fine. Exclude installed dependencies, compiled output, credentials and local data. Run the extracted app separately as described in [Run locally](print-club.html#run).
- If both are supplied, the embedded and standalone tarballs must match byte for byte. The checks catch common assembly mistakes. Review the complete contents and licensing separately before any transfer.

Opening an exported page directly (`file:`) shows the path under `downloads/` relative to the extracted site folder, including on Korean pages. Select the path to copy it. Copy the TGZ to your app folder or extract the Print Club ZIP separately. WebKit can open local archives as pages, so the HTML keeps each download link in an inert template. Only HTTP and HTTPS pages with JavaScript turn it into a link. With JavaScript off, use the displayed path on disk or append it to the site’s base URL.

## Verify a change

Run from the development checkout after `npm ci --ignore-scripts`. The page tests use `parse5`. The archive fixtures use `tar`, `zip` and `unzip`. The browser tests use the checkout’s Playwright and axe-core with Chromium. Append `--all` when Firefox and WebKit are installed. Use `--firefox` or `--webkit` for one engine. On macOS the test also accepts the checkout’s trusted `KKWARI_PLAYWRIGHT_FIREFOX` launcher adapter when the default app identity cannot start.

```sh
node --test docs/site/test/*.test.mjs
node docs/site/test/browser.mjs
node docs/site/test/feedback.mjs
```

The page tests feed the counter’s display code hand-written values and actions. The browser test serves an export with synthetic archives below a local URL prefix and opens both source and exported pages offline. These checks do not install or execute kkwari. It compares all six HTTP downloads byte for byte, checks that local paths select without navigating and repeats the path checks without JavaScript on disk and over HTTP. It checks keyboard navigation, fragment links, language changes, themes, copying to an in-memory clipboard, denied permissions and pages without JavaScript. It examines six widths with normal and doubled text. Chromium also checks print layout and scans light and dark views with axe. Review typography, focus, label placement and manual assistive technology behavior separately.

If the default Playwright Firefox application cannot start on macOS, these commands run the site checks with an isolated application data directory.

```sh
node scripts/client/mac-firefox.mjs --site --firefox
node scripts/client/mac-firefox.mjs --site-feedback --firefox
```

## Check an integrated candidate

Use the real private 0.4.0 package and optionally the unpacked Print Club source app. The test checks package metadata before installing and requires the same archive in the app’s `vendor/` directory. Prepare Rust with `wasm32-unknown-unknown` and cached dependencies first. The integration test installs in a fresh temporary npm app with npm and Cargo offline. It runs the Node.js example shown on the page and exercises JSON Lines and MCP over standard input and output. It checks stale revisions and verifies that hosted workflows and external calls cannot start in either tool. In Chromium it checks the English and Korean counters, a deliberate display error, the saved action after disconnecting, and GET and POST responses on a loopback test server. Append the extracted Print Club directory as a second argument to compare the documented host declaration and npm scripts. It does not launch the Go app.

```sh
node docs/site/test/installed.mjs dist/framework/kkwari-0.4.0.tgz
```

## Maintain the pages

Edit the words in [copy.json](copy.json), the examples in [source/examples.mjs](source/examples.mjs) and the page structure in [render.mjs](render.mjs). Preserve paired section IDs, `data-example` identifiers and the optional download comments. Never place the real archives in the source tree. CSS supplies the layout and system color scheme. JavaScript enhances copying, theme choice, navigation and language links. There are no remote fonts, analytics calls or runtime dependencies.

The inline wordmark and icon use the repository’s own `docs/brand/kkwari.svg` and `docs/brand/mark.svg`. The original botanical illustration was generated for this project with OpenAI ImageGen and encoded with cwebp. The [media record](media.json) contains the source and output digests, encoding options and asset commit. Include that entry in the development checkout’s `docs/open-source/media.json` review inventory at integration. No third-party site artwork or example app assets are used here.

## Design references

The [GOV.UK button guidance](https://design-system.service.gov.uk/components/button/) informed labels that describe what happens on activation. [Google’s guidance on procedures](https://developers.google.com/style/procedures) informed the sequence of an action followed by something you can check. For example, run the bot and check for `meter.clear` on line two. The [MCP tool specification](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) explains how clients discover and call tools. In kkwari, a separate list in the tool result describes what the counter currently allows.

The site separates getting started from deeper reading, as in [Rust’s learning paths](https://rust-lang.org/learn/) and its [first app](https://rust-lang.org/learn/get-started/). The guide lists prerequisites and gives an observable result at each step, following [Tokio’s tutorial](https://tokio.rs/tokio/tutorial) and [Hello Tokio](https://tokio.rs/tokio/tutorial/hello-tokio). A reader can follow the counter or jump to a specific API, a distinction also made in [Svelte’s overview](https://svelte.dev/docs/svelte/overview) and [guided tutorial](https://svelte.dev/tutorial/svelte/welcome-to-svelte). These links are background for maintainers. The exported site works offline.
