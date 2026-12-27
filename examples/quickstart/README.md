# Your first kkwari workflow

[한국어](README.ko.md)

Run from the root of the extracted source ZIP or the repository on macOS or Linux. Use Node.js 24+, stable Rust with Cargo and a native linker. Cargo may download locked dependencies on the first run. No npm install, browser, Go server, API key or AI model is needed.

```sh
node examples/quickstart/verify.mjs
```

Expect **five lines starting with `PASS`**. The [runner](verify.mjs) calls the public command line. The vote service is a local fixture. The last check starts a separate MCP process over standard input and output.

| Check | What must happen |
| --- | --- |
| [CLI quote](../../engine/features/edition/cases/quote.json) | 101 copies in two colours use 61 sheets and 122 impressions. The quote is KRW 15,760. Undo restores it. No service call. |
| [One vote](../../engine/features/vote/cases/single.json) | A reviewer submits once. A duplicate is refused. One vote is recorded and there is no status lookup. |
| [Refused vote](../../engine/features/vote/cases/denied.json) | A proposer can select a candidate. Submit returns `NOT_ALLOWED`. No submit or status call reaches the service. Zero votes are recorded. |
| [Lost receipt](cases/receipt.json) | The service records one vote and its reply is lost. The engine enters `voteUnknown`, looks up the original request once and refuses a second submission. |
| [MCP quote](mcp.mjs) | The client sends the action and revision it just read. Sending that revision again returns `STALE_VIEW`. The current quote stays at KRW 15,760. |

## Follow the missing receipt

```sh
./kkwari local edition run edition.quote '{"copies":101,"inks":2}'
./kkwari context vote --case lost
./kkwari local vote replay lost --json
./kkwari check vote --against examples/quickstart/cases --brief
./kkwari view vote --check
```

Look at `effects`. In the [built-in case](../../engine/features/vote/cases/lost.json), `vote.submit` occurs once and `vote.status` twice. The first lookup is automatic after 180 ms on the simulated clock. The user asks for the second one. In [our extra case](cases/receipt.json), the user tries to submit again instead. Only the automatic lookup reaches the service. Both lookups in the built-in case and the lookup in the extra case must use the original request ID.

`--against` adds JSON scenarios to the built-in tests. `--case` selects just one built-in case. Run them separately. On failure, replace `--brief` with `--json` to see the first difference and its reproduction arguments. Native checks compare web, CLI and MCP adapters without opening a browser.

## Change a rule

Each sheet folds into four page faces. A 14-page booklet needs **four sheets and two blank pages**. The binder accepts 48 pages and refuses 49. A refusal must leave the earlier plan intact.

```sh
node examples/quickstart/practice.mjs
```

The [exercise](practice.mjs) makes a temporary source copy, tests this rule, then tries a smaller binder. Look for `PASS`, `EXPECTED FAILURE` at `$.steps[1].reject`, then `PASS`. The middle line shows the old rule accepting 41 pages before the fix. The process exits successfully only after the revised rule passes. The exercise removes its copy.

To work through it yourself, use a fresh source copy. Copy the entire [booklet folder](booklet/) into a new feature directory. Stop if that directory already exists.

```sh
mkdir engine/features/booklet && cp -R examples/quickstart/booklet/. engine/features/booklet/
./kkwari context booklet --case reject
./kkwari check booklet --brief
./kkwari local booklet run booklet.plan '{"pages":14}'
```

1. In the **copied** [rejection case](booklet/cases/reject.json), change 48 and 49 to 40 and 41. Expect 10 sheets and zero blanks. Keep `INVALID_INPUT` on the second step.
2. Run `./kkwari check booklet --case reject --brief`. The second step must fail before you edit the rule.
3. In the copied [Rust handler](booklet/mod.rs) change `pages > 48` to `pages > 40`. Run `./kkwari check booklet --brief` again. Both cases must pass. The [input contract](booklet/contract.json) still accepts numbers from 1 to 64. The handler decides whether the binder can handle the job. The [view](booklet/views.json) exposes two values and one action.

## Start another workflow

```sh
./kkwari new stock --api
./kkwari context stock --case read
./kkwari check stock --brief
./kkwari local stock run stock.read '{"itemId":"ink"}'
```

Expect 42 units. In the newly created `engine/features/stock/cases/read.json`, try expecting 41. Run `./kkwari check stock --case read --brief` and inspect `$.expect.stockItem.available`. Restore 42. The second case requires a malformed reply to clear the previous result and offer another read. For a local counter with no service, start with `./kkwari new tally`.

## Optional browser check

Use npm and Python 3.9+. If you installed Rust through rustup, the first line adds the Wasm target.

```sh
rustup target add wasm32-unknown-unknown
npm run examples
```

Copy the entire printed line starting with `python3 -m http.server`, including the directory, and run it from the same folder. Open the [quote form](http://127.0.0.1:4185/quote.html) and click **계산하기** (calculate). The [form](../quote.html) uses the current offer and shows 15,760원. Set **부수** (copies) to 0 and calculate again to see the input warning. Restore 101 and calculate again to get 15,760원. Stop the server with Ctrl+C.

If the native build fails, check `node -v`, `rustc -V`, `cargo -V` and `cargo fetch --locked`. For a ZIP extraction that lost executable bits, use `chmod +x kkwari`.
