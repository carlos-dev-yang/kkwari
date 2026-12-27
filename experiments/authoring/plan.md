# Independent implementation trial

This is a development study. No external model API, user data or production service is needed. Freeze these tasks, the rubric and the evaluator before giving a task to an agent. A deterministic replay checks a submission. It cannot reproduce the time a model spent writing code.

## Schedule and measures

Run four independent pairs per task. Alternate order within each task. Each participant starts with a fresh context, the same agent default model and tools, and only its own disposable app. Issue the two tasks in a pair consecutively and alternate which arm starts first. Never disclose another submission or the evaluator. Each participant has 20 recorded operations in 420 seconds starting at the first request for the task. Use the runner for all file access and public checks. There is no feedback from the independent tests during authoring. The filesystem is shared, so this is an instruction boundary, not a sandbox.

The runner records elapsed time from start to finish, requested source files, bytes printed by the runner, user-authored bytes written, check durations and every check's submitted source. Count unfinished, invalid and failed submissions. Log whether the first successful write was a case, separately from acceptance. Use the full budget for an unfinished attempt. First pass means the first submitted check meets the whole rubric. Final pass means the submitted solution meets the rubric. Count total measured seconds across the four attempts in one arm per passing final submission, including failures. Do not divide by zero. Report setup, grading, failures and successful work separately. No model token accounting, price, attention or human productivity is inferred. Parallel jobs share CPU, disk and caches.

Also combine the final policy and new-feature submissions for the same language and repetition. Count overlapping written file paths before applying them to a fresh base. When paths are disjoint, check both behaviors together in the browser and run the full public checker. This measures collisions under a predefined ownership split. Separately record actual integration conflicts found while developing the framework.

## Tasks

1. Change the binder rule. Start with a working booklet planner, shared by all views, two independent examples and a warm verifier. Add a cover sheet above 24 pages. The twelve-sheet maximum includes the cover. Blank faces count only unused interior faces. Keep the last good plan after a refusal. The public schema stays fixed.
2. Add a workflow for packing an edition. Start with that same unmodified planner. Plain copies weigh 80 g, wrapped copies 105 g, a box holds 1,000 g, and no more than four boxes can be sent. Pack as tightly as possible without splitting a copy. Return the box count and unused copy slots. Preserve the last plan when an order is invalid. Verify the booklet still works.
3. Add a second DOM view to an installed counter. Compare the existing controller API with the generated reader from the same package. Both use one actual Worker. Check displayed values, available actions, a click captured before another view changed the count, detachment including a retained click, reattachment and shutdown. The public check exercises the happy path only.

For business tasks the comparison is a dependency-free, shared JavaScript module with independent Node checks vs an installed kkwari feature with native checks. No duplicated UI rules in the comparison. The two implementations have different tooling, languages and assurance requirements. Their common score comes from the same independent browser observations. The UI task isolates the interface choice. The small sample has no inferential power and does not predict an individual team's savings.

## Additional UI condition before enrollment

A retained order handler in the renderer test app could submit after its screen had been removed, even though the original offer was still valid in another view. Commit `4d1d848` added per-screen lifetimes after the first protocol was written. Before starting any participant, add four more UI assignments with the same task and scoring. They receive the screen-specific `attach()` and `detach()` interface. Run one alongside each UI pair, alternating the order of the original two arms. Count a retained handler as a failure if the app state changes after detachment. This is a separate, descriptive condition. The prompt explains that the API manages teardown so it measures the combined effect of the interface and its documentation.
