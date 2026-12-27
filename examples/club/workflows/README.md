# Print Club workflows

Run `node setup.mjs` from the installed app directory. On first setup it copies these four starter directories to `engine/features/` and installs the app’s host settings. **Edit the copies in `engine/features/` from then on.** Setup keeps existing engine files.

Each workflow owns its Rust rules, contract, scenarios, offline service and expected views. Each app versions its own contracts independently of the lab demos. No development checkout is needed. These contracts require a signed-in session with the `review` scope for browser use.

| Workflow | Contract | Focused examples |
| --- | --- | --- |
| `market` | 7 · `customer` | `review` changes allowed actions without a request. `revoked` clears the view. `lost` checks order and cancellation receipts. |
| `social` | 2 · `member` | `sort` checks both post orders after a lost like receipt and one status lookup. |
| `pulse` | 2 · `observer` | `window` switches from 5 to 15 minutes, blocks a tick during pause and resumes on the selected interval. |
| `gallery` | 2 · `audience` with `voter` or `curator` | `change` moves one vote. `curator` closes an empty round and hides the personal choice and voting eligibility. |

Gallery v2 adds `works[].canCast` to the voter view. Rust uses the same rule to reject a duplicate vote and to mark eligible works. Render a vote control only with the current cast action. The flag alone never authorizes a vote. The server still checks the round and voter.

## Change one rule

For a feed ranking change, describe the expected post order and requests in `engine/features/social/cases/` first. Run the case, then change the ranking in `engine/features/social/mod.rs`. The controller should still offer `social.sort` and send no request for it. Run these commands from the app directory without a browser or Go process.

```sh
./node_modules/.bin/kkwari context social --view --case sort
./node_modules/.bin/kkwari check social --case sort --brief
./node_modules/.bin/kkwari check social --brief
./node_modules/.bin/kkwari check --brief
```

Run `npm run build` to check and update the browser files.

## Offline fixtures

Each case starts fresh. The cart holds at most two blue prints and uses separate sample data for paged history. The feed uses one author with distinct post IDs. Chart samples cover the exact requests in the cases. The poll fixture has one voter and no running clock. Some cases combine voting and moderation to test command order. The role-specific assertions in `views.json` check the separate controls. The live app uses the Go service for accounts, stock, time and saved changes.
