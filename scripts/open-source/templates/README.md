# kkwari (꽈리) · 0.2 source review

**The UI handles input and display. The engine runs the business logic.**

In a cart, the UI sends a quantity change and displays the result. The Rust engine calculates shipping and decides whether to offer checkout. A real service must still authorize each write, check the price and remember the result for that request.

This kit lets you try the same division of work with a print quote and a vote. It includes Rust workflows, local fixtures, CLI, MCP over standard input and output, and sources for six static Wasm examples. The live browser app, its Go service, the document server and the browser SDK kit require the full development checkout.

## Run five checks

On macOS or Linux, start in this directory with Node.js 24+, npm, stable Rust, Cargo and a native linker. Cargo may download the locked crates on the first build. You can run these checks without npm dependencies, a browser, API keys or an AI model.

```sh
node examples/quickstart/verify.mjs
```

Expect five `PASS` lines. The quote for 101 copies in two colours costs KRW 15,760. A permitted vote saves once, a denied vote saves nothing and a lost reply causes a status lookup without another write. An MCP client gets the same quote and the controller rejects a stale action.

## Follow one decision

```sh
./kkwari context vote --case lost
./kkwari check vote --against examples/quickstart/cases --brief
./kkwari view vote --check
```

Compare [the recovery case](examples/quickstart/cases/receipt.json) with the [vote contract](engine/features/vote/contract.json). The kit includes one executable, `./kkwari`. The full development checkout retains an additional launcher for compatibility with the previous CLI name.

## Try one policy change

```sh
node examples/quickstart/practice.mjs
```

The [booklet exercise](examples/quickstart/practice.mjs) lowers a binder's limit from 48 pages to 40 in a temporary copy. Look for `PASS`, then `EXPECTED FAILURE` at `$.steps[1].reject`, then `PASS`. The old rule accepts 41 pages. The corrected rule refuses 41 and keeps the previous plan. Follow the [English](examples/quickstart/README.md) or [한국어](examples/quickstart/README.ko.md) walkthrough to make the change by hand.

## Check the kit

```sh
rustup target add wasm32-unknown-unknown
npm run verify
```

`npm run check` runs the Rust workspace tests, native comparisons, vote view check and quickstart. `npm run examples` builds the static examples, imports the generated package and Worker modules in Node and runs the Wasm quote. The two commands together make up `npm run verify` in this ZIP.

To try the [quote form](examples/quote.html) in a browser, use Python 3.9+ to run the loopback server command printed by the build. Open [the served page](http://127.0.0.1:4185/quote.html), press **계산하기** and check for 15,760원. Stop the server with Ctrl+C. The automated imports do not exercise a browser.

## Review status

[REVIEW.txt](REVIEW.txt) identifies the commit. This copy is for private review. See the [MIT terms](LICENSE) for original code and guides. Public posting and reporting contacts await confirmation. There is no supported production version. Keep sensitive information out of public issues.

[Contribution guidance](CONTRIBUTING.md) · [Conduct](CODE_OF_CONDUCT.md) · [Security](SECURITY.md) · [Third-party review](THIRD_PARTY.md)
