# Run a print quote

[한국어](README.ko.md) · [Examples](../README.md) · [Rust rules](quote/mod.rs) · [Inputs and actions](quote/contract.json)

This local quote uses the Coast print and shipping terms from [Print Club](../club/README.md). It requires no login and sends no order or payment.

## Review a quote over MCP

With the [prerequisites](../../docs/framework/README.md) installed, run this in the repository root to compare CLI and MCP and keep the app.

```sh
npm run demo -- quote --keep
```

To include seats and booklet, use `npm run demo -- --keep`. Use the printed `cd` command to enter the app, then specify the quantity and budget in KRW. Omit `--minimum` to accept only the requested quantity. Omit `--confirm` to review only.

```sh
node quote.mjs 5 96000 --minimum 3 --confirm
node quote.mjs 5 95999 --minimum 4 --confirm
```

The first command reviews four prints and confirms them. The second stops because the maximum of three falls below the minimum of four. Exit codes are 0 for a successful review or confirmation, 1 for a stopped request and 2 for an option or format error.

## Compare with the browser

Run these commands from the repository root.

```sh
npm ci
npx playwright install chromium
rustup target add wasm32-unknown-unknown
npm run demo -- quote --web --keep
```

Use the printed `cd` command to enter the app. See `quote` in `comparison.json` for the [comparison](../../scripts/framework/print.mjs). To try an interface yourself, choose one command.

```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory dist
./node_modules/.bin/kkwari run quote
./node_modules/.bin/kkwari mcp quote
```

Use the same quantity and budget for **Review** on the [page](http://127.0.0.1:8080/) and `quote.review` over [MCP](../../docs/framework/headless.md). Sessions are independent.

```json
{"quantity":3,"budgetKrw":50000}
```

| Request | Expected result |
| --- | --- |
| [Exactly three](quote/cases/budget.json) | ₩72,000 exceeds the budget. The previous quote cannot be confirmed. |
| [Allow fewer and authorize confirmation](quote/cases/confirm.json) | Two cost ₩51,000 with shipping. Review the suggested one with the same budget, verify ₩27,000, then use **Confirm** or `quote.confirm` with the latest revision. |
| [Two for ₩26,000](quote/cases/shipping.json) | Even one exceeds the budget. No alternative is offered. |
| [Two for ₩26,999](quote/cases/cutoff.json) | `maxAffordableQuantity` is 0. The `minimumTotalKrw` including shipping is ₩27,000. No alternative price or review prompt appears. |
| [Four for ₩51,000](quote/cases/pair.json) | With permission to accept at least two, review and confirm the maximum of two. |
| [Three for ₩50,999](quote/cases/cutoff.json) | The maximum is one. If the customer requires at least two, stop without another review or confirmation. |

[Rust](quote/mod.rs) computes the maximum affordable quantity. The [MCP client](quote.mjs) checks the customer's permission to substitute, minimum quantity and authorization to confirm.
