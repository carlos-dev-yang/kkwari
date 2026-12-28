# Print Club

[한국어](README.ko.md)

One Worker runs the shop, feed, live chart and vote in this Korean-language demo. You run the Go server on your computer. It accepts only local connections, checks permissions and saves changes in `club.json`. The project maintainers receive no orders, posts or votes. No money changes hands.

## Start from the repository root

Use macOS or Linux with Node.js 24+, npm, stable Rust, Cargo, rustup, a native linker and Go 1.23+. The first build may download Rust and Go dependencies.

```sh
rustup target add wasm32-unknown-unknown
npm run pack:framework
node scripts/club/isolated.mjs
```

This installs the local kkwari package into a new directory outside the checkout, checks the examples and builds the four Rust workflows and the Go server. **Change to the directory printed as `location`**, then start the app.

```sh
npm start
```

## Sign in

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

The installer copies `workflows/` and `tests/` into `engine/features/` and `host.json` to `engine/host.json`. Edit those copies. Try this [cart review](tests/market/cases/review.json) from the installed app, even with the Go server stopped.

```sh
./node_modules/.bin/kkwari context market --case review
./node_modules/.bin/kkwari check market --case review --brief
```

Two Blue Garden prints cost **₩56,000** through review and back. Only review offers `market.order`. Neither step sends another request.

- To [change a rule](workflows/README.md), write the expected result in the relevant case before editing `mod.rs`. Run `npm test` and `npm run build`.
- Edit `web/` for UI changes. For [Go changes](server/acceptance.md), run `(cd server && go test ./...)` and `npm run server`. Restart after edits. Go loads web assets at startup.
