# An approval that outlives its order panel

The first [authoring study](../authoring/plan.md) used a local counter for the UI task. Every submitted panel passed. A second question emerged while working on Print Club. Can a coding agent add an order panel safely when two panels can see the **same** live order, and an asynchronous confirmation can return after one panel has closed?

This follow-up uses a real Go ledger and the installed Worker. It compares two interfaces of the **same** framework. It cannot establish that kkwari improves on other frameworks.

## Before asking an agent

Freeze this plan, the two instructions, the runner and the separate evaluator. Check the evaluator with positive and negative controls. Use one reviewed 0.4.0 package and one compiled Print Club application for the study. The observer starts fresh browser state and an empty temporary Go ledger per invocation. No saved orders, passcodes or customer data are used.

Run four pairs. In odd repetitions issue the controller task first and in even repetitions issue the attached reader task first. Each task uses a new context and the same default agent model. Start both jobs in a pair consecutively. Give neither agent another solution or a copy of the evaluator. Shell access is restricted by instruction and recorded operations, without a machine sandbox. The app and study scripts are separate from the writable trial folder.

The common brief specifies what a panel must do. The last paragraph tells the agent how to call its one interface. The only file it may edit is a blank panel module. No score depends on code style, how guards are implemented or whether an old callback opens a dialog without sending anything. The approval callback represents the user's decision. The actual action, price, transport and durable storage come from the application. Agent-authored code must be trusted and reviewed. Never use this tool to grade untrusted code.

## Outcomes to preserve

- A public check exercises a single successful order, the rendered price and cleanup. It may be run repeatedly. The full evaluator stays hidden during authoring. All runs have 12 operations or 420 seconds, including start and finish. A participant submits a check before finishing.
- An independent full check exercises two mounted panels and adverse timing. Count the first check and final submission separately. Evaluate identical source once per participant and reuse the outcome. Preserve failures at the first failed observation. Incomplete attempts count against the full budget and fail final acceptance.
- Compare final acceptance first. Report event counts, check retries, bytes presented and submitted, the range and median elapsed time, and public checking time separately. Time runs from first opening the task to submission. It includes queueing and public checks, excludes prior setup and hidden grading and cannot be interpreted as tokens, cost or human performance.
- After grading the original submissions, any failed participants may receive one round of feedback identifying only the observed failure. Keep these assisted corrections and their timing outside the primary result. Infrastructure errors interrupt evaluation and require a documented rerun.
- The main test compares the offer from click time with subsequent state. A retired screen cannot prevent a write already admitted by the engine. A service still needs server-side authorization and deduplication. The task checks this sample under controlled conditions.

An easier or faster implementation in this small sample would justify another test on a live product. It cannot establish a general improvement. In particular, the prompt describes the API and its lifetime guarantees. The wording, interface and example are a combined intervention.
