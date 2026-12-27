# kkwari @VERSION@ · framework source candidate

[한국어](README.ko.md) · [Installed CLI and SDK](packages/kkwari/README.md) · [Examples](examples/README.md) · [Design](docs/architecture/README.md) · [AI authoring study](docs/authoring/README.md)

**How should a web app let AI agents and bots automate a task that people perform on screen?**

A Reset button tells a person when the counter can be cleared. How does a bot find out if it can’t see the button?

kkwari returns the current values and available actions together. Add one to the counter and `meter.clear` appears in the list of actions. The page can connect it to a button. The bot can read the action name and input format in the response.

A browser Worker runs the Rust rules. The [CLI and MCP tools](docs/framework/headless.md) run public workflows with no external requests in separate sessions. Use the browser example for sign-in and server writes.

A coding agent can check those same rules without a browser. The [independent acceptance case](examples/acceptance/capacity.json) starts at 9,999. Adding two should fail and leave the total intact. Adding one should then take the total to 10,000. Neither step should make a network request.

@LEGAL_EN@ This archive comes from commit `@COMMIT@`. Before running the code, compare the ZIP checksum with one from a trusted source. A match alone cannot establish authorship.

## AI task results

All 28 AI submissions passed on the first check. In a prepared app, agents changed a policy faster with kkwari than with shared JavaScript, but took longer to add a workflow. Counting setup reversed the policy result. The median rose to 30.99 s with kkwari and 28.44 s with JavaScript. The [study](docs/authoring/README.md) covers seven conditions, eight paired integrations and the limits of the comparison. It used a package built before the adapter loading fix.

After that fix, AI agents tried two ways to handle an approval that arrives [after the order panel closes](evidence/approval/README.md). All eight solutions passed both the first and final checks. One agent revised a passing solution, so the evaluator graded nine versions. In a separate test, removing one guard let a closed panel place an order. Later revisions fixed an npm installation issue and changed the package and license credits. Compare the [package checksums](evidence/approval/README.md) to identify each build.

To recalculate both sets of results, use Node.js 24 or later in the extracted folder. Run `node experiments/authoring/report.mjs --check` and `node experiments/approval/report.mjs --check`. Both commands work offline without installation. They read the submissions as data and leave the browser tests for a separate run.

## Rebuild the local package

From the extracted folder on macOS or Linux, run the following command with Node.js 24 or later and npm. Packaging works offline without Git history, an npm install or a Rust build.

```sh
npm run pack:framework
```

The [packer](scripts/framework/pack.mjs) takes files from the [installation list](scripts/framework/files.txt), then checks the installed bytes against the originals in a fresh npm app. It writes `dist/framework/kkwari-@VERSION@.tgz` and a hidden file that identifies the archive it created. Keep the hidden file for future builds. If you see `OUTPUT_CONFLICT`, move the edited files aside before trying again.

The extracted root is a private npm workspace. Use the tarball to install kkwari in a separate app.

## Verify the package in a temporary app

Install the current stable Rust toolchain with Cargo, rustup and a native linker, then add the Wasm target. On the first build, Cargo may need network access to download the versions in the lockfile.

```sh
rustup target add wasm32-unknown-unknown
npm run verify
```

`npm run verify` checks both studies, then runs the [installation test](scripts/framework/verify-app.mjs) with a freshly packed tarball and an empty npm cache. The test creates a temporary app and runs without a browser.

- The test changes the rule to silently cap an oversized addition at 10,000. Both starter cases still pass. The independent case must flag the incorrect acceptance at `$.steps[1].reject`. After the test restores the rule, all three cases must pass.
- The test puts a string in a boolean field that simulates a stock failure. Validation must stop before any case runs and point to `$.steps[1].faults.malformed`.
- With the stock case restored, the test checks all four starter cases for the counter and public stock read. Expect 12 native comparisons and 24 comparisons in the combined native and Wasm build.

The test also submits 9,999, 2 and 1 in separate JSON Lines and MCP sessions. Both must retain 9,999 after rejecting 2 and then reach 10,000. A separate build includes the independent case and checks all five cases 30 times in total, 15 with native Rust and 15 with the same Wasm binary. No model calls or API keys are needed.

Once Cargo has cached the Rust dependencies, repeat the test offline with `CARGO_NET_OFFLINE=true npm run verify`.

## Install kkwari in your own app

Return to the extracted folder. The commands below use local npm files. For an existing npm app, set `TARBALL` and `CASES` here, switch to your app and resume at `mkdir -p vendor`. Keep your existing `package.json`. If the app already has `engine/` or a vendor archive with the same name, use a new app.

```sh
TARBALL="$PWD/dist/framework/kkwari-@VERSION@.tgz"
CASES="$PWD/examples/acceptance"
APP="$(mktemp -d)"
cd "$APP"
printf '%s\n' '{"name":"counter-app","private":true,"type":"module"}' > package.json
mkdir -p vendor
cp "$TARBALL" vendor/
npm install --offline --ignore-scripts --no-audit --no-fund --save-dev ./vendor/kkwari-@VERSION@.tgz
./node_modules/.bin/kkwari init
./node_modules/.bin/kkwari new meter
./node_modules/.bin/kkwari context meter --case add
./node_modules/.bin/kkwari check meter --brief
./node_modules/.bin/kkwari check meter --against "$CASES" --brief
./node_modules/.bin/kkwari new stock --api
./node_modules/.bin/kkwari check --brief
./node_modules/.bin/kkwari build --brief
```

The first `check meter` runs two starter cases. Adding `--against` includes the independent capacity case. Expect three cases, nine comparisons and zero external requests. Keep those expectations separate from the rule as you edit it.

Edit the cases, contract, Rust rule and view expectations in `engine/features/`. If present, `engine/AGENTS.md` lists the checks for the coding agent. Keep the vendor archive and lockfiles for reinstalls.

## Connect the workflow to an existing form

@GUIDES@

Start with one form action. Leave the input field, focus and draft value in the component. Let the workflow decide whether to accept the quantity and remove the duplicate limit check from the form. Submit the action that came with the displayed value, passing the original `FormData` or an object with an integer `amount`. You can leave the rest of the app as it is.

For a view you can remove, use `const screen = app.flows.meter.attach()` and read actions from that screen. Call `screen.detach()` when you remove it. Saved actions from that view can no longer submit.

Serve your page and the whole `dist/kkwari/` directory on localhost or over HTTPS. The [installation guide](packages/kkwari/README.md) shows how to start the app once per document and share the controller. Set `endpoint` to a same-origin POST path only when the build reports `requiresEndpoint` as `true`.

For local rules, `kkwari run meter` and `kkwari mcp meter` each start a new public session with no extra permissions. See the [host protocol](packages/kkwari/HOST.md) for workflows that require sign-in.

To try a complete UI, return to the extracted folder and copy [Print bench](examples/standalone/README.md) or the [React, Vue and DOM counter](examples/renderers/README.md) to a new folder. The [optional browser checks](examples/README.md) use Playwright in that copy. The npm package excludes the examples, UI libraries and study files.

For sign-in, writes and live updates, extract `kkwari-@VERSION@-club-source.zip` next to this folder. Check that the two READMEs list the same source commit. Follow the companion README to copy your tarball, start the Go service and place an order using two browser sessions. This example omits the original photographs.

Read the [review process](CONTRIBUTING.md), [security guidance](SECURITY.md), [participation guidelines](CODE_OF_CONDUCT.md) and [third-party scope](THIRD_PARTY.md).
