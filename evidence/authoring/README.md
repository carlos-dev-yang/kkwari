# Can an agent change one decision with less work?

[한국어](README.ko.md) · [Design questions](../../docs/research/README.md) · [Follow-up with actual orders](../approval/README.md)

**The result depended on the change.** With a working booklet planner, agents submitted a cover rule sooner in kkwari. Adding preparation to each attempt reversed that result. Adding a packing workflow took longer and touched more files. Both approaches passed every evaluated submission. We saw no difference in the failure rate.

## What the agents did

We ran 28 fresh Codex agent contexts using the same default model on a shared Mac. Each agent received one [brief](../../experiments/authoring/brief.mjs) and a disposable app. The first two tasks compare a reusable JavaScript module, with its own Node verifier, against a Rust workflow in an installed 0.4.0 development build. Neither app duplicates the business rule in its UI. The third compares three ways of connecting a second DOM panel to the same installed counter. It uses an actual Worker.

The [plan](../../experiments/authoring/plan.md) and [browser evaluator](../../experiments/authoring/observer.mjs) were committed before enrollment at `eb34d28`. We added the attached reader condition at `6d88279` before the first run. Four repetitions per condition, alternating the original pair's order. The attached reader ran last in each UI group. Every author had 20 operations and 420 seconds from requesting the task. Access through the runner was an instruction, not a filesystem isolation guarantee.

## How much work?

Times measure opening the task through submitting a checked answer. They include public checks, waiting for tools and scheduling. All columns except **seconds per pass** are medians of four runs, or their range. Seconds per pass divides total elapsed time by final passes. Reported bytes cover complete writes including examples and spaces. Files read counts distinct requested source files. Returned bytes include instructions, requested source and tool replies.

| Task | Interface | Seconds, median (range) | Seconds per pass | Files read / written | Bytes returned / written |
| --- | --- | ---: | ---: | ---: | ---: |
| Cover policy | JavaScript | 28.39 (27.01–31.19) | 28.74 | 3 / 5 | 2,857 / 2,644.5 |
| Cover policy | kkwari | 23.80 (23.39–24.58) | 23.89 | 5 / 4 | 4,422 / 1,748 |
| New packing workflow | JavaScript | 24.48 (23.46–26.29) | 24.68 | 3 / 4 | 2,947 / 2,051.5 |
| New packing workflow | kkwari | 32.39 (31.61–35.03) | 32.86 | 5 / 7 | 4,519 / 3,281 |
| Second panel | Controller | 14.11 (13.22–15.30) | 14.18 | 1 / 1 | 1,317 / 824 |
| Second panel | Shared reader | 14.42 (14.27–16.18) | 14.83 | 1 / 1 | 1,258 / 795 |
| Second panel | Attached reader | 12.96 (12.57–13.40) | 12.97 | 1 / 1 | 1,367 / 635.5 |

**What if each attempt starts from scratch?** Add the recorded steps for each run before taking the median. For the cover rule, setup plus authoring took 28.44 s in JavaScript and 30.99 s in kkwari. Including independent grading raised those times to 28.78 s and 42.46 s. For the new workflow the corresponding figures were 24.52 s and 39.32 s before grading, 24.91 s and 52.93 s after. These are partial costs. Installing the separate grader copy is excluded. The attached counter also lost its time advantage with setup included (30.44 s compared with 28.86 s for the controller).

**Setup matters.** The business tasks started with warm verifiers. Their setup took a median 6.89–7.41 seconds in kkwari and 41–43.5 ms in JavaScript. The check inside the timer took 1.84–2.00 seconds and 36–40 ms respectively. Independent grading added 11.63–12.91 seconds and 345–392.5 ms. The UI condition built the Worker before the timer started. See [unrounded data](summary.json) for setup, checks and grading in every group.

## What passed and what differed?

- **28 of 28 first checks and 28 of 28 final submissions passed.** Zero public failures and zero revisions after a check. Each first and final snapshot was identical and graded once. Authors saw their own examples or three simple UI observations. The held-out browser checked 15 steps for the cover, 18 for packing and 9 for the panel. For example, refusing page 45 must preserve the 44-page result. A detached panel must stay empty and a new mount must immediately see 13.
- **63 case files, 117 input steps.** In a [later arithmetic review](../../experiments/authoring/case-audit.mjs), we parsed the submitted case data and recomputed refusals and final results without loading the submitted code. All agreed. Agents wrote 55 of the 63 files before the implementation. Eight were inherited. For the cover task JavaScript agents independently added 2,917 bytes of malformed-input cases. This accounts for roughly 80% of the 3,630-byte difference in total writes. For packing, kkwari required 3,871 bytes of contract and view expectations across four submissions. Compare [JavaScript](runs/feature-js-1.json) and [kkwari](runs/feature-kkwari-1.json). Removing tests would change the task.
- **8 of 8 paired integrations passed.** Each pair combined one independently written cover change and one packing workflow. The runner limited edits to distinct paths, so zero overlaps were possible by construction. The original 33 observations per pair ran the two tasks in separate pages of one combined build. The [supplementary replay](../../experiments/authoring/replay-all.mjs) additionally issues five pairs of concurrent calls in a single document, including malformed first inputs, independent refusals and success after refusal. Real shared-file conflicts are listed in [development decisions](../../docs/research/README.md).
- **UI lifetime needs its own proof.** Both reader types and the raw controller passed. The attached group received a longer explanation and all four authors also checked the current handler themselves. The counter test checks snapshot identity after a short wait. It cannot establish zero network traffic. See the [second study](../approval/README.md) for real order requests and storage.

## Recheck the numbers

Run from the development checkout. The data check uses Node.js 24+ and does not execute participant code.

```sh
node experiments/authoring/report.mjs --check
node experiments/authoring/report.mjs --costs
node --test experiments/authoring/*.test.mjs
```

Review [the submissions](runs/) before replay. The following commands build trusted code and start local Chromium. See [requirements and participant instructions](../../experiments/authoring/README.md).

```sh
npm run pack:framework
node experiments/authoring/replay-all.mjs
```

Use `--pairs` to run only the integrations. To inspect one submission, read the `events` array in [one record](runs/policy-kkwari-1.json), find its `submission` hash in `snapshots`, and look up that hash in `outcomes`. [Paired results](merges/) and [the summary](summary.json) keep the original times. Runs used Node 26.8.1, npm 11.19.0, rustc 1.93.0 and Chromium 151.0.7922.34 on macOS arm64. The research archive was built from sources present at `c59bab0`, SHA-256 `88c889a94bd2de5fbc05e17453ebbbc46e848162ecc1e73a896721870a360792`. Subsequent packaging work changed the optional imports in the Worker. Replay prints both hashes. Replaying acceptance does not recreate an agent's elapsed time.

Four repetitions, one machine, different languages, different testing obligations and shared caches limit these observations. The [four Rust policy submissions](runs/) even have identical implementation bytes. Fresh contexts are no guarantee of independent solution strategies. We measured neither tokens nor money. There is no estimate of long-term maintenance, human productivity or savings for a team.
