# kkwari examples

[한국어](README.ko.md) · [Install in an existing app](../docs/framework/README.md)

**Compare how people and agents [book two seats](booking/README.md).** A person confirms on a web page. An agent reads values and available actions through MCP without looking for a button. When a change from four seats to five is refused, both example clients stop before confirming the previous four.

Each guide starts from a clone and runs the installed CLI in a separate app. The npm package contains no examples.

## Run the comparison

From the repository root, check the [prerequisites](../docs/framework/README.md) and run the following command.

```sh
npm run demo
```

The [script](compare.mjs) installs the package in a temporary app and calls the CLI and MCP. Compare an exact request for seven seats with permission to accept the room capacity, a refused 52-page job and a [print quote](print/README.md) including shipping. The client follows explicit conditions without a model or API key.

| Install one workflow | CLI and MCP | With Chromium |
| --- | --- | --- |
| [Seats](booking/README.md) | `npm run demo -- seats` | `npm run demo -- seats --web --keep` |
| [Booklet](../docs/framework/booklet.md) | `npm run demo -- booklet` | No dedicated page. Omit `--web`. |
| [Print quote](print/README.md) | `npm run demo -- quote` | `npm run demo -- quote --web --keep` |

Add `--keep` to retain the temporary app and `comparison.json` at the printed paths. After [browser setup](print/README.md), use `--web --keep` and the printed `cd` and Python commands to open the [page](http://127.0.0.1:8080/). `npm run demo -- --web --keep` installs all three workflows together, tests both pages and retains the quote page.

## Without a backend

| Example | What to try |
| --- | --- |
| [Counter](../README.md#try-a-counter-from-source) | Add one from the terminal. The response now offers Reset. Try the same rules from a [script or MCP client](../docs/framework/headless.md). |
| [Booklet](../docs/framework/booklet.md) | Lower the limit from 48 to 40 pages. Check that rejecting 41 keeps the previous plan. No browser required. |
| [Seat booking](booking/README.md) | Change the limit once in Rust and observe the same refusal in the browser and MCP. Close a panel to expire only the approval it holds. |
| [Print quote](print/README.md) | Review a quantity and budget. Only when authorized, review the suggested quantity with shipping before confirming. |
| [React, Vue and the DOM](renderers/README.md) | Add one in each view. Disconnect all views, add one again and reconnect. All three show **4**. |

## With a local service

These examples run on your computer. Choose one when you need to test a service boundary.

| Example | Service | What to try |
| --- | --- | --- |
| [Paper inventory](../docs/framework/rest.md) | Node, GET | Map a catalog response. From 50 sheets with 8 on hold, offer **42**. |
| [Print bench](standalone/README.md) | Node, POST | Switch views during a stock request. Try a failed read, a retry and a 401. |
| [Print Club](club/README.md) | Go, sessions and live updates | Use separate browser profiles. Order two prints for ₩56,000 in one and check live sales in the other. The service saves changes locally. |

Pick one of [Print Club's four workflows](club/workflows/README.md) to start. Follow [feed sorting](club/tests/social/cases/sort.json) to see the order change without another service call. For a write, follow the [lost order reply](club/tests/market/cases/lost.json) to see how the client looks up the result with the original reference.

To connect your own service, see the [host protocol](../packages/kkwari/HOST.md).
