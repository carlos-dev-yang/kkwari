# Changing a kkwari workflow

Work from the application root containing `node_modules/kkwari`. Use its installed
CLI. The example below assumes the workflow is called `meter`.

```sh
./node_modules/.bin/kkwari context meter --case add --view
./node_modules/.bin/kkwari check meter --case add --brief
```

1. Read the request and the smallest relevant case in `engine/features/meter/`.
   For a new workflow use `./node_modules/.bin/kkwari new meter` or append
   `--api` for a read. Run `init` only in a new app with no `engine/`.
2. Before editing implementation, write expected values from the requirement.
   Cover success, the boundary just outside it, and failure of any external call.
   In `cases/*.json` specify input, scope, phases including the starting
   phase, ordered effects and final data. Put the expected error in the step's
   `reject` field. Use actual booleans and integers. Keep expected results
   independent of the implementation. Never regenerate them from a run.
3. Change `contract.json` for commands, transitions, fields, visibility or grants.
   Version a changed public contract. Put the principal's `grants` in
   `views.json` with the case, step, scope, fields and actions. For a named
   list, include its visible columns, for example
   `"groups":[{"name":"works","fields":["title","votes"]}]`.
   Check omissions as well as inclusions. A full build also checks that
   each approved contract under `engine/published/` still has a workflow.
   In `mod.rs` keep business decisions deterministic. Pass external data in
   through declared effects. The service must enforce authorization and safe
   writes independently of client checks.
4. Run `./node_modules/.bin/kkwari check meter --brief`. On failure remove
   `--brief` to see the first difference and its path. Use `--against <dir>`
   for a separate acceptance suite. Fix the first divergence. Preserve
   independent tests, including any red case you started with.
5. Run `./node_modules/.bin/kkwari check --brief`, then
   `./node_modules/.bin/kkwari build --brief` for the Worker and types.
   Stop on nonzero exit. Old output can survive a failed build. Never edit
   `dist/kkwari/`, the installed package, or the cache to make a test pass.

## For screens and integrations

Open one app per page. For each replaceable screen create a reader with
`const screen = app.flows.meter.attach()`. Render the
current row and actions from the same frame. Clear the screen on `undefined`.
Invoke the displayed function with the user's input. A receipt identifies one
submission. A subscription supplies the current state and may skip intermediate
values. After losing a reply, use the recovery read with the original reference.
An early lookup miss does not prove that a delayed write will never arrive.
Allow resubmission only after a definitive outcome. Call `screen.detach()`
on removal. Retained actions will reject with
`STALE_VIEW`. A shared Reader’s unsubscribe alone leaves actions usable.
Never infer permission from a button.

After touching a screen, compare the displayed value and available actions
against independent expected values in a real browser. Check detach, reattach,
an expired action and a delayed response where applicable. A successful Rust
check cannot catch an incorrect DOM expression. Report commands, first failure,
changed files, final results and anything you could not check.
