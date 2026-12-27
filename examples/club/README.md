# Print Club

[한국어](README.ko.md)

One Worker runs the shop, feed, live chart and vote in this Korean-language demo. The local Go server checks permissions and saves changes. No money changes hands.

## Run the standalone ZIP

Use macOS or Linux with Node.js 24+, npm, stable Rust, Cargo, rustup, a native linker and Go 1.23+. Install the Wasm target once with `rustup target add wasm32-unknown-unknown`.

No checkout is required. Extract the ZIP and run these commands in the writable folder with `package.json`, `package-lock.json` and `vendor/kkwari-0.4.0.tgz`. The bundled npm package installs with an empty cache. The Rust target and first Cargo and Go builds may require network access.

```sh
npm ci --offline --ignore-scripts --no-audit --no-fund
npm test
npm run build
npm run server
npm start
```

`npm test` uses local scenarios. The build also checks Wasm.

Leave the server running. Open the printed `url`, select `mina`, enter the value of `codes.mina` in **입장 코드** and press **입장하기**. Use `jun` and `codes.jun` in a second browser or profile. Ordinary tabs share a login. Keep the codes private.

## Try two browsers

All three accounts can shop, post and watch activity and votes. Start with an empty cart and an open round.

1. **Review.** As `mina`, press `+` on **블루 가든**, then **주문 검토**. The total is ₩31,000 including ₩3,000 shipping. Open the same URL in another `mina` tab and add a second print. Back in the first tab, the old confirmation disappears. Review the new ₩56,000 total with free shipping.
2. **Order.** Go back locally with **돌아가기**. Review again and press **주문 확정** once. If the reply is lost, use **결과 확인** when offered to check that submission. To restore stock, choose **주문 내역 → 주문 취소 → 취소 확정** before printing starts at 60 seconds.
3. **Feed and chart.** On **한눈에**, publish with **게시하기** as `mina`. Like and comment as `jun`. Both browsers update without reloading. Pause the chart in **라이브**, post again in the other browser and resume.
4. **Vote.** In **투표**, vote as `mina` and `jun`. Changing a choice keeps the count at two. Choose **로그아웃** as `jun` and sign in as `curator`. Only the curator can start a timer (**타이머 시작**, 5–600 seconds), close voting (**즉시 마감**) and start a new round (**다음 회차**). The curator cannot vote.

Change notices arrive over SSE for the feed and chart, and WebSocket for the cart and vote. During reconnection, the screen shows the last received values.

## Restart and edit

Stop with Ctrl+C. Run `npm start` again and use the new URL and codes. Keep `club.json` private. It retains carts, orders, posts and poll state. Sessions and request counters reset. The UI shows the latest 30 orders per account, 24 posts and four comments per post.

- The ZIP omits `engine/`. The first `npm test` or `npm run build` copies `workflows/` to `engine/features/` and `host.json` to `engine/host.json`. Edit those copies. For the [cart example](workflows/README.md), set expectations in `engine/features/market/cases/review.json` before changing `mod.rs`. Check with `./node_modules/.bin/kkwari check market --case review --brief`, then run `npm test` and `npm run build`.
- Edit `web/` for UI changes. For [Go changes](server/acceptance.md), run `(cd server && go test ./...)` and `npm run server`. Restart after edits. Go loads web assets at startup.

## From a full framework checkout

The original checkout omits the app lockfile and tarball. Run `npm run pack:framework` then `node scripts/club/isolated.mjs` at the repository root. Run `npm start` in the built folder printed as `location`.
