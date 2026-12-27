# Reviewing the kkwari 0.2 source kit

This is a private review. External code submissions are closed. Invited reviewers can share a small, synthetic example through their invitation channel in English or Korean. Follow the [conduct](CODE_OF_CONDUCT.md) and [security](SECURITY.md) guidance.

## Reproduce a decision

Follow the [setup instructions](README.md) and run these commands from the extracted directory.

```sh
node examples/quickstart/verify.mjs
./kkwari context vote --case lost
./kkwari check vote --case lost --brief
```

The last case checks that a lost acknowledgement triggers a lookup instead of a second vote. Include the revision in [REVIEW.txt](REVIEW.txt), your OS and tool versions, the initial state, permissions, expected requests and first difference. Use `--json` for an exact path. Remove secrets, personal information and private paths.

## Test a proposed change in a disposable copy

1. Write down a success, a refusal and an external failure before editing the rule. Keep expected results independent of the implementation. Use `--against` for extra cases as shown in the [quickstart](examples/quickstart/README.md).
2. Declare the types, permissions, transitions and effects in `contract.json`. Put the decision in `mod.rs`. Keep I/O, time and environment inputs in the host. Explain any public contract change, version increase and migration.
3. For the vote example, run `./kkwari view vote --check` to check the fields and actions. Run `./kkwari check --brief` and `npm run check` for the native checks. With the Wasm target installed, run `npm run verify` to include the static examples.

These checks cover the source kit. They do not exercise a live browser or Go service. Keep the [third-party review](THIRD_PARTY.md) with the kit and leave distribution decisions to the owners.
