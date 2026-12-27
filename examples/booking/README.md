# Meeting seats in two panels

[한국어](README.ko.md) · [Examples](../README.md)

Close the request panel while its approval is waiting. That approval expires. The desk can still confirm the same two seats. Both panels share one app in this document. Everything stays in memory, so reloading clears the exercise. No seats are reserved on a server.

## Run outside the checkout

Start at the repository root with Node.js 24+, npm, stable Rust, Cargo, rustup, a native linker and Python 3. The first build can download Rust dependencies.

```sh
npm run pack:framework
rustup target add wasm32-unknown-unknown
repo="$PWD"
app="$(mktemp -d)"
cd "$app" && printf '{"name":"booking","private":true}\n' > package.json
npm install --ignore-scripts --save-dev "$repo/dist/framework/kkwari-0.1.0.tgz"
./node_modules/.bin/kkwari init
cp -R "$repo/examples/booking/seats" engine/features/
./node_modules/.bin/kkwari context seats --case confirm --view
./node_modules/.bin/kkwari check seats --case confirm --brief
./node_modules/.bin/kkwari build --brief
cp "$repo/examples/booking/index.html" "$repo/examples/booking/app.mjs" dist/
python3 -m http.server 8080 --bind 127.0.0.1 --directory dist
```

Open [the local page](http://127.0.0.1:8080/). Python only serves the static files in `dist/`. Once **Review** is enabled, you can disconnect from the network and finish the exercise. The seat selection stays in this tab’s memory. Reconnect before reloading to fetch the files again. Stop the server with Ctrl+C.

1. Click **Review**. Both panels show `2 under review`.
2. Click **Hold approval**, then **Close** in Request. Click **Deliver held approval**. The saved function rejects with `STALE_VIEW` and Desk still shows two seats under review.
3. Click **Confirm** in Desk, wait for `2 confirmed`, then close Desk. Reopen both panels. Both start at `2 confirmed`, with no further confirmation available.

[The UI](app.mjs) uses one `app.flows.seats.attach()` per panel. The delayed approval holds the exact function from Request. Calling `detach()` invalidates that function while the shared app keeps the result.

Try again after a reload. This time, keep Request open and review a different quantity after holding the approval. Delivering the earlier approval also returns `STALE_VIEW`. It belonged to the previous quantity.

## Change the limit without opening a browser

The [contract](seats/contract.json) accepts quantities 1–8 for review. [The room policy](seats/mod.rs) permits up to four. In the temporary app, edit `engine/features/seats/`. Start with [the capacity case](seats/cases/capacity.json). Change the boundary to three accepted, four refused, and expect the previous three seats to remain under review. Run the commands below before changing the rule and again after it. The old rule first fails at `$.steps[1].reject`.

```sh
./node_modules/.bin/kkwari context seats --case capacity
./node_modules/.bin/kkwari check seats --case capacity --brief
```
