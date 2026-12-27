# What happens if approval arrives after a panel closes?

[한국어](README.ko.md) · [Earlier tasks](../authoring/README.md) · [Study plan](../../experiments/approval/plan.md) · [Run the evaluator](../../experiments/approval/README.md)

Two panels display a valid ₩31,000 order. A person clicks in one panel, then closes it. An approval arrives. The other panel is still entitled to submit. A server receiving a request at this point cannot know that it came from a retired panel.

**The distinction we could demonstrate was where the check runs.** We could not demonstrate a lower author error rate. Both interfaces passed all eight implementations.

## One change that made a difference

The [observer controls](../../experiments/approval/observer.test.mjs) use the real Worker and a Go ledger. With the raw controller, removing the UI's check for a closed panel let the delayed approval send and store one order. In the attached-reader control, `screen.detach()` invalidated that panel's function even though the same order remained current in the other panel. There were zero stale order messages. In both working implementations the final approved order succeeded despite its panel closing before the response.

The [short reference panel](../../experiments/approval/panel.mjs) was written **after** the study. It checks the action before opening a dialog and calls the captured function when the person approves. It has no separate mounted flag and never looks up a replacement action after approval. It relies on the SDK during that interval. The UI still needs to call the returned cleanup. A server must check authority, quantities and prices and handle duplicate requests.

## What AI authors actually wrote

The [brief](../../experiments/approval/brief.mjs), [runner](../../experiments/approval/study.mjs) and [rubric](../../experiments/approval/rubric.md) were in place at `7e48aa8` before enrollment. Eight fresh Codex contexts on the same machine each implemented one module against a prebuilt 0.4.0 Print Club app. Each public check had six observations. Each independently graded source went through 19 observations including simultaneous panels, equal-priced replacement, a feed reorder, a delayed reply, real storage and shutdown.

| Interface | First / final passes | Public checks | Median seconds (range) | Median bytes returned / written | Median public check time |
| --- | ---: | ---: | ---: | ---: | ---: |
| Controller | 4/4 · 4/4 | 5 | 17.93 (16.32–31.73) | 2,448 / 1,118 | 727 ms |
| Attached reader | 4/4 · 4/4 | 4 | 15.86 (14.10–21.11) | 2,426 / 999.5 | 808 ms |

- [One AI agent](runs/controller-1.json) revised a passing submission before finishing. Both versions passed the independent check. That produced **nine graded snapshots for eight AI tasks**. There were zero public check failures, no hidden feedback and no assisted corrections.
- Every full evaluation saw one order attempt, one stored order of ₩31,000, and no order message during the stale-approval checks. No panel made its own network request. The observer [counts actual order messages](../../scripts/club/link.mjs) and separately checks the ledger. It cannot count calls rejected locally.
- We also read the [submitted modules](runs/). All used subscriptions for display. Even the four attached-reader submissions used their own flag to check panel lifetime. The smaller byte count does not show that the authors knew how much code they could omit.
- Time includes public checks, waiting and the final submit command. It excludes setting up the app and independent grading. Both groups wrote one file. Written bytes include complete rewrites. These were small, concurrent tasks in Chromium with different API instructions. Their ranges overlap. No production traffic, developer fees, token counts or long-term maintenance were measured.

## Verify without running submitted code

```sh
node experiments/approval/study.mjs --check
node --test experiments/approval/results.test.mjs
```

The [summary](summary.json) records the archive, Wasm, build and Go fingerprints. [Replaying](../../experiments/approval/README.md) executes the reviewed modules in fresh sessions. The first observer self-test exposed a missing public observation while approval was pending. We added that checkpoint before enrollment. The 14 initial controls then passed. A later test runs the short panel above.
