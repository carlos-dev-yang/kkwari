# Changing a kkwari workflow

Work from the app root containing `node_modules/kkwari`. Use its installed CLI.
For an existing workflow start with a related case such as the counter’s `add`.

```sh
./node_modules/.bin/kkwari context meter --case add
```

For a **new case**, use `context meter` to list existing cases before choosing
one. For a **new workflow**, run `./node_modules/.bin/kkwari new meter` or
`./node_modules/.bin/kkwari new stock --api` for a read, then inspect a case.
Run `init` only in a new app with no `engine/`.

Use the filename without `.json` for `--case` and the `case` field in `views.json`.
For `cases/reject.json` use `reject`, regardless of the scenario's `name`.
Read `sources` and check `files` for other relevant files, such as helper Rust
modules or `fixture.mjs`, in `engine/features/<id>/`. Ordinary `context` already
includes `views.json` when present. `--view` narrows the output to the contract,
selected case and view assertions. Neither form validates the workflow.

## Write the expected behavior first

Derive success, boundary and external failure cases from the request.
Each file in `cases/` needs `name`, `scope`, `steps` and `expect`. Include
`expect.phases` starting at the initial phase, `expect.effects` in order
and the final data. When asserting `expect.requests`, list every request
in order with `action`, `input` and `afterMs`. Use real booleans and integers.
Preserve independent acceptance tests. Never regenerate expectations from a run.

| Situation | What to check |
| --- | --- |
| Input outside the schema | The case itself fails validation. Test the invalid input separately at the CLI or browser boundary. |
| Command refused without a state change | Use step `reject` with `NOT_ALLOWED` for an unavailable action or `INVALID_INPUT` for a rule violation. Check the previous value and actions. Omit `faults`. |
| Business refusal changes phase | Declare the transition and public reason in `contract.json`. For example, return `Ok(Change::to(Phase::SeatDeclined).error(Problem::Unavailable))` in Rust. Omit step `reject`. Check `expect.code` (`UNAVAILABLE`), `expect.phases`, the reason and `expect.actions` in the case. Check visible `fields` and `actions` in `views.json`. |
| Accepted read fails | On a stock read, `"faults":{"malformed":true}` produces `INVALID_RESPONSE` and `"faults":{"offline":true}` produces `TRANSPORT`. Assert the error in `expect.code`. A step's `expect` compares the entire result at that step. |
| Write reply lost | Set `"faults":{"drop":true}`. Expect one write and its automatic recovery read with the original reference in `expect.requests`. |

Run `./node_modules/.bin/kkwari check meter --case add` with the chosen case.
Before changing the implementation, confirm the first difference matches the
intended change. Investigate unexpected failures before continuing.

## Implement and verify

1. Declare commands, transitions, fields, visibility and grants in `contract.json`.
   Version a changed public interface. Keep decisions deterministic in `mod.rs`.
   Pass external data through declared effects. For integrations also check
   `engine/reads.json` for public GET routes or `engine/host.json` for signed-in
   workflows. The service enforces authorization and safe writes independently.
2. In `views.json` specify case, step, scope, grants, visible fields and actions
   per role. Include named list columns, e.g.
   `"groups":[{"name":"works","fields":["title","votes"]}]`.
   Check omissions too. A focused case can report `viewChecks: 0`.
3. Rerun the same case, then `./node_modules/.bin/kkwari check meter --brief`.
   A single-case check skips minimum coverage. The workflow needs at least
   two internal cases, a step `reject` or top-level `expect.code`, each command
   accepted, each output covered, request arguments for every external command,
   and a lost reply with recovery for every write. `--against <dir>` adds
   independent cases. Keep the internal examples.
4. Run `./node_modules/.bin/kkwari check --brief` to check all workflows together,
   then `./node_modules/.bin/kkwari build --brief` for native and Wasm checks,
   the Worker and types. A full build also checks each approved workflow under
   `engine/published/`. On failure drop `--brief` for details. Never publish
   stale output or edit `dist/kkwari/`, the package or the cache to pass a test.

## Screens and integrations

Open one app per page. For each replaceable screen create a reader with
`const screen = app.flows.meter.attach()`. Render the current row and actions
from the same frame. Clear the screen on `undefined`. Invoke the displayed
function with the user's input. A receipt identifies one submission. A
subscription supplies current state and may skip intermediate values.
Call `screen.detach()` on removal. Retained actions reject with `STALE_VIEW`.
A shared Reader’s unsubscribe alone leaves actions usable.

Each client, including a direct MCP client, must check user consent before
substituting a value or confirming it. The public local examples do not
authenticate users or place orders.

An offered action can still refer to an earlier request after a refusal.
Invalidate prior approval on a new request or refusal. Confirm only after
a successful review with matching values and revision. Rereading an earlier
value does not renew approval. After losing a write
reply, look up the original reference. An early miss can precede a delayed
write. Allow resubmission only after a definitive outcome.

Test changed screens in a real browser. Compare the displayed value and
available actions with independent expectations. Check detach, reattach,
expired actions and delayed replies where applicable. Report changed files,
the first difference, commands, results and any untested behavior.
