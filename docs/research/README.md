# Web applications for people, AI agents and bots

[한국어](README.ko.md) · [Install](../framework/README.md) · [Run Print Club](../../examples/club/README.md) · [Architecture](architecture.md) · [Failure reports](failures.md)

A button tells a person what they can do next. **Should a bot have to wait for the page to render and find that button to do the same thing?** If the app can tell an agent which actions are available and what input they take, the UI can present those choices in whatever way works best for people.

A small counter illustrates the idea. At first the only action is to add an amount. Add 3 and the app returns the total along with a new option to clear it. The web UI can now show a reset button. A bot can ask the same workflow for available actions through [MCP](../framework/headless.md) and call `meter.clear`. It doesn't need the button's label or location.

The [browser, CLI and MCP test](../../packages/kkwari/test/headless-browser.mjs) opened three independent instances and compared the totals and available actions. When the count reached 10,000, all three rejected an attempt to add 1 with `INVALID_INPUT` and kept the total unchanged. **This comparison covers a public workflow that runs locally.** Orders requiring sign-in have a separate browser test with a live Go service. The installed CLI and MCP tools cannot place orders.

## AI as a user and as a developer

In a [complex client](../client-complexity.ko.md), permissions and server replies affect what a user can do next. If the only place to find those rules is the code that renders a button, an automation client has to reconstruct them. In kkwari, one response lists both the values a caller may see and the actions it may take. The decisions should be reproducible even with every screen removed.

The [acceptance criteria](../principles.ko.md) call for independent engines to start with the same state and permissions and receive the same inputs and external replies in the same order. The checks compare results, intermediate transitions and outgoing requests.

**If AI does most of the coding, what should change about web application architecture?**

An agent changing one rule should be able to work from the relevant module's contract and a few short examples, then check the change without a UI. Tracing the rendering order of every screen would defeat that purpose. kkwari checks contracts and examples at development time and lets the app choose how to present and connect each workflow.

Agreement across interfaces says little about how much code an agent has to read or change. A separate [authoring study](../../experiments/authoring/plan.md) recorded elapsed time, files read and written, and repeat attempts. An independent evaluator checked the submitted code.

## An order function that outlived its panel

AI agents worked in parallel on the workflows, SDK, screens and tests. One question surfaced as they connected those pieces. If the app offers an action now, how long should the caller be able to use it?

The approval study connected two test panels in one tab to the Print Club Worker and Go server. The buyer requests approval for a ₩31,000 order in one panel and closes it. The other panel can still place an order. A late approval from the closed panel must never start a new order. If the app already accepted the order and only the reply is late, processing should continue. Closing the tab shuts down the engine. The server keeps the order and can report what happened to it.

1. A saved order function still worked after the test screen unsubscribed. In Print Club the button handler checked whether its panel was still open. Calling a saved `frame.actions.order` directly bypassed that check. As long as the same order was valid in another panel, the closed panel's function could still submit it.
2. Unsubscribing from a shared Reader stops updates but leaves its actions available. Commit `4d1d848` added a per-screen Reader to the [SDK](../../packages/kkwari/sdk/flows.mjs). A panel calls `attach()` to receive current values and available actions, then `detach()` to expire just its own actions. The [study plan](../../experiments/authoring/plan.md) added this option at `6d88279`, before the first participant started.
3. At `43c0b7d` all four Print Club panels switched to attached Readers. Running an old cleanup function twice could also erase a new panel in the same place, so the second call now does nothing. In the [regression test](../../scripts/club/panels.mjs) the saved function failed with `STALE_VIEW`. No order went out and none was saved. The test then submitted a new order, held the reply just after Go saved it and closed the panel. The same Worker sent the order once, and the server recorded one ₩31,000 order.

The [design draws on several precedents](architecture.md). Elm separates updates from presentation, Crux separates a Rust core from external effects, and React provides an interface for subscribing to an external store. kkwari uses one tool to check workflow contracts, run examples, verify which fields and actions a screen may use and test the Wasm build that ships. Within a document, multiple UIs share one controller and one Worker. [Rust](../../examples/club/workflows/market/mod.rs) handles calculations and decides which request comes next. Go controls [access and storage](../../examples/club/server/domain.go) and rechecks the [order terms](../../examples/club/server/domain_market.go).

## Time to complete each task

**In a prepared app, agents changed an existing cover rule faster with kkwari and added a new packing workflow faster with shared JavaScript.** When each run included preparing the app from scratch, JavaScript was faster on the cover rule too.

Each condition ran four times with the same default model and a fresh context each time. The first two tasks compared a shared JavaScript module with kkwari. The last two compared UI interfaces within kkwari. The attached Reader always came last in each group of counter trials, so the order may have affected the result.

Agents could run public checks but had no access to the independent grading criteria during the task. Times are medians from opening the task through running those checks and submitting an answer.

| Task | Median time to submission |
| --- | --- |
| Add a cover sheet above 24 pages | Shared JavaScript 28.39 s · kkwari 23.80 s |
| Add a workflow to count boxes and unused slots | Shared JavaScript 24.48 s · kkwari 32.39 s |
| Add a second counter panel | Controller 14.11 s · shared Reader 14.42 s · attached Reader 12.96 s |
| Handle delayed order approval across two panels | Controller 17.93 s · attached Reader 15.86 s |

For the cover rule, adding setup and authoring time for each run before taking the median gave 28.44 s for JavaScript and 30.99 s for kkwari. Including independent grading brought those figures to 28.78 s and 42.46 s. Both totals exclude installation of a separate copy for grading.

Agents implemented each business rule once in both approaches. Extra cases for rejecting malformed input in JavaScript accounted for 2,917 bytes, about 80% of the difference in total bytes written for the cover rule.

For the packing task, agents read a median of three files and wrote four in [JavaScript](../../evidence/authoring/runs/feature-js-1.json). They read five and wrote seven in [kkwari](../../evidence/authoring/runs/feature-kkwari-1.json). Outside the timed task, median setup and independent grading times were 0.04 s and 0.39 s for JavaScript, and 7.41 s and 12.91 s for kkwari. The [original records](../../evidence/authoring/summary.json) list setup, authoring and grading separately.

## Independent grading and a deliberate fault

Across the [28 initial tasks](../../evidence/authoring/README.md) and [eight order tasks](../../evidence/approval/README.md), the code from the first public check and the final submission both passed independent grading in every run. **The study found no difference in failure rates.** One [agent working on approvals](../../evidence/approval/runs/controller-1.json) revised the code once after passing the first public check and ran it again. Both versions were graded after submission.

Each final order submission passed [19 checkpoints](../../experiments/approval/rubric.md), sent zero orders from expired approvals and stored one valid order. Yet [all four implementations using an attached Reader](../../evidence/approval/runs/) kept a separate variable to track whether the panel had closed.

Did the UI still need to check after approval arrived? A [reference implementation written after grading](../../experiments/approval/panel.mjs) left that decision to the SDK. In a [control test](../../experiments/approval/observer.test.mjs), removing one check from a panel that used the controller directly let a late approval place a ₩31,000 order from a closed panel. The attached Reader example sent no order in the same situation. The deliberate fault was part of a separate test and did not count toward participant scores.

## Merge conflicts in parallel work

All [eight paired integrations](../../evidence/authoring/merges/) passed. The study assigned each author a separate set of files from the start.

In framework development, merging CLI and MCP work produced conflicts in two files. Merging public HTTP reads produced conflicts in six. Both merges touched the [package file list](../../scripts/framework/files.txt) and [packaging tests](../../scripts/framework/pack.test.mjs). The second merge had to keep both the [CLI](../../packages/kkwari/bin.mjs) restrictions on local workflows and the checks on public routes.

## Reproduction and limits

Run these commands with Node.js 24+ from the root of the full development checkout. The first runs 25 cases without a UI, including [revocation during subscription](failures.md). The next two recalculate the study results.

```sh
node --test tests/client/owned-lifetime.test.mjs
node experiments/authoring/report.mjs --check
node experiments/approval/report.mjs --check
```

[Replay the edits](../../experiments/authoring/README.md) or [recheck the orders](../../experiments/approval/README.md) to verify behavior. Replaying code cannot reproduce the time spent writing it. With four runs per condition on one machine, the studies could not isolate the effects of language, tooling and instructions. They did not measure token use, fees or human productivity.

As workflows and screens multiply, will a rule change cost less to understand, implement and verify? That [long-term question](../engine-goals.ko.md) needs evidence from real products. The studies did not compare bot success rates or completion times for operating the UI and calling a workflow directly. The [field record](field-notes.md) has space for the scope of a change, the first failure, revisions, verification and review time, merge conflicts and defects found later.
