# kkwari examples

[한국어](README.ko.md) · [Install in an existing app](../docs/framework/README.md)

**Start with [seat booking](booking/README.md)** to see how two panels share a workflow. Review two seats and hold approval in the first panel. Close that panel, then deliver the approval. The saved action expires with `STALE_VIEW`. The second panel can still confirm the seats.

Each guide starts from a clone and runs the installed CLI in a separate app. The npm package contains no examples.

## Without a backend

| Example | What to try |
| --- | --- |
| [Counter](../README.md#try-a-counter-from-source) | Add one from the terminal. The response now offers Reset. Try the same rules from a [script or MCP client](../docs/framework/headless.md). |
| [Booklet](../docs/framework/booklet.md) | Lower the limit from 48 to 40 pages. Check that rejecting 41 keeps the previous plan. No browser required. |
| [Seat booking](booking/README.md) | Close and reopen both panels. They share the confirmed quantity until reload. |
| [React, Vue and the DOM](renderers/README.md) | Add one in each view. Disconnect all views, add one again and reconnect. All three show **4**. |

## With a local service

These examples run on your computer. Choose one when you need to test a service boundary.

| Example | Service | What to try |
| --- | --- | --- |
| [Paper inventory](../docs/framework/rest.md) | Node, GET | Map a catalog response. From 50 sheets with 8 on hold, offer **42**. |
| [Print bench](standalone/README.md) | Node, POST | Switch views during a stock request. Try a failed read, a retry and a 401. |
| [Print Club](club/README.md) | Go, sessions and live updates | Use separate browser profiles. Order two prints for ₩56,000 in one and check live sales in the other. The service saves changes locally. |

To connect your own service, see the [host protocol](../packages/kkwari/HOST.md).
