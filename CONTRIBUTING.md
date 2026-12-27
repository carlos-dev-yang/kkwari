# Contributing to kkwari

External code submissions are closed while the project confirms contribution terms and private reporting contacts. The [MIT terms](LICENSE) apply to original project code, examples and guides. Invited reviewers can send non-sensitive feedback through their invitation channel. Use synthetic examples and follow the [conduct](CODE_OF_CONDUCT.md) and [security](SECURITY.md) guidance.

Start with [the question behind the design](docs/research/README.md) and [the release checklist](docs/open-source/checklist.md). For research, fix a task and independent outcome before collecting results. Keep failed attempts and report setup costs. Use [field notes](docs/research/field-notes.md) for experience from a real app.

## Pick the project you are changing

Use `kkwari-0.4.0-source-candidate.zip` for the framework and `kkwari-0.4.0-club-source.zip` from the same commit for the optional Go example. The older `kkwari-source-review.zip` contains the 0.2 lab only. The full development checkout contains both lines of work, including `packages/kkwari/`. Its installable manifest is staged from `manifest.json`. Keep a new example under `examples/` and outside the package file list. Changes to shared Rust, controller or adapter code must pass both sets of checks.

For the **0.4 package**, start with Node.js 24+, npm, current stable Rust with Cargo, a native linker and the `wasm32-unknown-unknown` target. Run `npm run test:framework` from the full development root. This creates a local tarball and tests a separate consumer without installing lab dependencies. For browser changes, also run `npm ci`, `npx playwright install chromium` and `npm run test:framework:web`. Use `npm run bench:framework` for changes to compilation, caching or the size of generated outputs.

In an **installed app**, use `./node_modules/.bin/kkwari context <feature> --case <name>`, add an independent case and run `./node_modules/.bin/kkwari check <feature> --brief`. Run the installed `build` command to verify the native and Wasm versions together before serving the generated folder.

## Reproduce a 0.2 lab issue before editing

Start in the project root on macOS or Linux with Node.js 24+ and stable Rust with Cargo. Use `./kkwari` in both the 0.2 source kit and the full development checkout. The compatibility launcher for older scripts ships only in the full checkout.

```sh
node examples/quickstart/verify.mjs
./kkwari context vote --case lost
./kkwari check vote --case lost --brief
```

Report the source revision, OS and tool versions, smallest input, initial state, scope, expected requests, forbidden operations and first actual difference. Use `--json` for the path or reproduction arguments. Remove credentials, account data, local paths, unpublished customer rules and raw production traces.

## Change one decision

1. Start with the expected success, refusal and external failure. Describe which requests may reach the host. For a write, include a lost acknowledgement and recovery by the original request ID.
2. Put these cases in `engine/features/<id>/cases/`. Use `--against` for additional independent scenarios. Preserve the separately reviewed expectations in `tests/acceptance/` and `tests/fixtures/`. Never regenerate answers from a run.
3. Declare types, permissions, transitions and effects in `contract.json`. Keep business rules in `mod.rs` and I/O, time and environment inputs in the host. A public contract change needs a higher feature version, a compatibility note and migration instructions. Review baseline changes separately.
4. For a view change, write the expected fields and actions in `views.json` or `tests/controller/<id>.json` first. Check the projection with `./kkwari view <id> --check`. A view permission does not authorize publication.
5. Run the focused check, then `./kkwari check --brief` and `npm run check`. Use `npm run verify` for browser or delivery changes. In the source review bundle this builds the static Wasm examples. The full development tree also has browser and Go tests. State which tree and commands you tested.

For a new module, follow the [quickstart](examples/quickstart/README.md) in a disposable copy. Keep generated files, private keys and live service data out of commits.

For source packaging, list every proposed path and its origin, check [third-party material](THIRD_PARTY.md) and verify a fresh extraction from the same commit. Report the ZIP checksum separately from full checkout results. A passing build leaves publication approval with the owners.

## Proposed review process

Once contributions open, confirm you have permission to submit the work, including any employer or third-party material. Discuss changes to public APIs, permissions and distribution boundaries before implementation. A small fix can start with a reproducer. Use English or Korean. Include the before and after behavior, a runnable case, the first failing assertion and the checks that passed. Identify who authorizes a write, what the UI can see and how a previous client will behave.

Maintainers review compatibility and tests. Owners approve changes to licensing, supported versions, reporting contacts and publishing access. A person independent of the author should review changes to permissions, accepted baselines or release workflows. Document the decision and migration in the pull request. Acceptance of a patch does not grant release access.
