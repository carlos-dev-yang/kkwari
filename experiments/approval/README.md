# Can an agent implement an order confirmation that survives a screen change?

[Study plan](plan.md) · [Rubric](rubric.md) · [Results](../../evidence/approval/README.md) · [결과](../../evidence/approval/README.ko.md)

Use Node 24+, Go 1.23+, Rust stable with the Wasm target, the full development dependencies and Playwright Chromium. Each evaluation opens a real session against a fresh temporary database. The checkout supplies the **test harness**. Only the compiled application, its static assets and the Go binary run as the product.

## Recount the original records

From the root with Node.js 24+, run `node experiments/approval/report.mjs --check` or `node experiments/approval/report.mjs --submissions`. The [report](report.mjs) reads the eight records, checks the first and final versions against the summary and can print all nine graded modules. Neither command executes submitted code. The development command `node experiments/approval/study.mjs --check` uses the same report.

## Reproduce

Review [the participant submissions](../../evidence/approval/runs/) before executing them. Only use trusted code and a trusted isolated app. These tools cannot safely execute untrusted JavaScript.

```sh
npm run pack:framework
study=$(mktemp -d)
node scripts/club/isolated.mjs --output "$study/club"
KKWARI_APPROVAL_APP="$study/club" node --test experiments/approval/observer.test.mjs
node experiments/approval/study.mjs replay "$study/club"
```

The first command after installation checks the evaluator with positive and deliberately broken controls. It also runs a [reference panel](panel.mjs) written after grading. The replay compares all independent outcomes with the recorded order counts, amounts and first failures. All product fingerprints are reported. A different local toolchain can change them. No claim about elapsed time can be reproduced by replaying code.

## Run a new participant

After setup, run `node experiments/approval/study.mjs prepare controller "$study/club"` or replace `controller` with `screen`. Give a fresh agent the printed directory, the environment required to find Node and Chromium, and only the instructions below.

> You are an independent AI participant implementing a browser panel. Use only the shell with `node work.mjs` operations in that directory, no other commands, tools, delegation, external references or files. Use `node work.mjs start` first. Write the entire module with `node work.mjs put` and a shell heredoc. Run `node work.mjs check` when ready and retry if needed. End with `node work.mjs finish`. You may perform several operations sequentially in one shell call. Do not inspect the evaluator. Report completion without including paths.

Keep the app intact. From the checkout, run `node experiments/approval/study.mjs grade "$participant"` with the participant directory. Save new runs separately. Preserve failures and the originally frozen records.
