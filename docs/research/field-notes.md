# Testing a real change

[Research questions](README.md) · [연구 질문](README.ko.md)

No production adoption or long-term team outcome has been recorded here. Use one entry per real change. Agree on the acceptance cases before implementation and preserve any negative outcome. Record unavailable measures as unknown.

## Before implementation

- What is the smallest observable change? Which decisions are duplicated in which screens today? Link only to approved public examples.
- Choose a comparison in the same product. Record the author, model version if known, toolchain, existing tests, accessible files, service dependencies and warm cache state for both attempts. Identify any advantage from seeing an earlier solution.
- Specify the initial state, grants, ordered replies and an independent expected result, including one refusal and any writes allowed. Name the first difference that would disprove the change.

## After implementation

| Measure | Existing approach | kkwari | How to reproduce |
| --- | --- | --- | --- |
| Scope of source requested, paths read and files changed | | | |
| Time to first runnable submission, checks and fixes | | | |
| First independent result, first mismatch and final result | | | |
| Reviewer time, integration conflicts and resolution | | | |
| Remaining UI decisions and retained business logic | | | |
| Build setup, incremental check, download size, cold start | | | |
| Later regressions, follow-up date and abandoned work | | | |

Keep customer data, tokens, internal URLs, browser profiles and private conversations out of these records. Redact the smallest reproducible example and review it before sharing. Explain where work moved, what is enforced, what failed and what the evidence cannot answer. If real costs or usage limits are available, report them separately from elapsed time and source bytes.
