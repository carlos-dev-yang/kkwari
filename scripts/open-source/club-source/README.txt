# Print Club · kkwari 0.4.0

[한국어](README.ko.md) · [Workflows](workflows/README.md) · [Go checks](server/acceptance.md)

One browser Worker runs a print shop, a social feed, a chart and a vote. Rust handles the client rules. Go checks permissions and saves changes on this computer. The Korean UI uses six CSS prints. No payment is taken.

**Unpublished source example.** Original code and guides use the [MIT License](LICENSE). [Third-party review](THIRD_PARTY.md) and project approval for external distribution are pending.

## Run with the matching framework

Check both ZIPs against trusted checksums. Extract this app and `kkwari-0.4.0-source-candidate.zip` side by side from commit `@COMMIT@`. The two READMEs should show the same commit. Start inside `kkwari-0.4.0-club-source/`. The framework ZIP supplies the local npm package. This app includes neither that package nor a lockfile.

On macOS or Linux use Node.js 24+, npm, stable Rust with Cargo, rustup, a native linker and Go 1.23+. npm installs from the local tarball with an empty cache. The Wasm target and the first Rust and Go builds may need internet access.

```sh
@RUN@
```

Open the printed `url`. Choose `mina`, put the value of `codes.mina` in **입장 코드** and press **입장하기**. Keep the terminal codes and the local ledger `club.json` private. Ctrl+C stops the server. Restarting gives you a new URL and codes while retaining the ledger.

## Try a stale order

1. Add one **블루 가든** with **+** and press **주문 검토**. The total is ₩31,000 including shipping.
2. Open another tab in the same profile and add another copy. The first tab withdraws its old confirmation. Review ₩56,000 with free shipping and press **주문 확정** once. Check **주문 내역** for one order.
3. Sign in as `jun` in a different profile. Post a message with **게시하기** and vote in **투표**. Watch the other window update. The cart and vote receive WebSocket changes. The feed and chart use SSE. Only `curator` can close the vote.

## Change one rule without the UI

The first test or build copies `workflows/` into `engine/features/` and `host.json` to `engine/host.json`. Edit the copies. Set expectations in `engine/features/market/cases/review.json` before editing `mod.rs`. Run `./node_modules/.bin/kkwari check market --case review --brief` without Go or a browser. Rebuild with `npm run build` and restart to see the changes.
