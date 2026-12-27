# Replaying the authoring tasks

[Plan and scoring](plan.md)

Run from the development checkout with its Node dependencies, Chromium and Rust toolchain installed. Prepare the local tarball with `npm run pack:framework`. Only run submissions from trusted authors. Compiling an app or running JavaScript executes local code.

```sh
node experiments/authoring/study.mjs prepare policy kkwari
```

The output names a new disposable app. Use the same command with `feature` and either `js` or `kkwari`, or with `ui` and `controller`, `flows` or `screen`. In that directory, run `node work.mjs start`. Use only the reported operations to change files. Finish with `node work.mjs finish` after running `node work.mjs check`. The first run of each command counts, including any failure.

From the checkout, grade a completed run with `node experiments/authoring/study.mjs grade /path/to/app`. The observer keeps the acceptance tests separate from the working folder. Keep the resulting report before removing the disposable app.

## Repeat a recorded evaluation

Use `node experiments/authoring/study.mjs replay <record.json>` for one author. Use
`node experiments/authoring/study.mjs combine <policy.json> <feature.json>` for two
authors using the same language and repetition. Each operation installs into a
new directory. A replay compares acceptance and observation counts. The recorded
time will differ. A new package may produce a different result. Use the recorded
revision and package for a historical comparison.

## Instructions for a new participant

Give each participant the following instructions in a fresh conversation. Replace
the directory and environment settings for the local installation. Do not include
the scoring files, previous answers, a repository link or the comparison arm.

> Work only in the assigned disposable directory. Use the shell only with
> `node work.mjs` operations. No other commands, tools, delegation, external
> references or files. Use `node work.mjs start` first to read your task.
> Read the supplied files with `node work.mjs read PATH ...`. Write whole files
> with `node work.mjs put PATH` using a shell heredoc. You can perform multiple
> operations sequentially in one shell call. If this task requires case files,
> write examples before implementation. Run `node work.mjs check` on your
> completed solution and retry if needed. End with `node work.mjs finish`. The
> budget is 20 operations and 420 seconds starting at start, including finish.
> Do not inspect the test harness. Report completion without including paths.

Run only trusted source. The runner limits inputs and records operations. It
cannot isolate a malicious participant. A participant can leave the study
directory through other tools. Review all submissions before replay.
