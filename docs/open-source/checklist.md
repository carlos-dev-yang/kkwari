# Release checklist

[한국어](checklist.ko.md) · [What kkwari does](../../README.md) · [Results and limits](../../evidence/framework/v0.4/README.md) · [Artifact commands](README.md)

**0.4.0 source is public.** Build and review the following archives locally. The first source to review is `kkwari-0.4.0-source-candidate.zip`. It contains the installable framework sources, example apps and the independent authoring records. It excludes the development history, photographs, demo credentials, compiled products and installed dependencies. The full development ZIP is for maintainers. Keep it private.

For live workflows extract `kkwari-0.4.0-club-source.zip` beside the framework folder. This optional app supplies the Go service and sources for orders, sales, posts and voting. It includes neither photographs nor a prebuilt package. Compare both commit IDs and checksums, then follow the companion README.

## Technical review

Run in a clean development checkout with the [framework prerequisites](../framework/README.md), Git, Python 3, Go 1.23+ and the browser tools. Keep the exact revision and tool versions. Review all code you intend to run.

| Check | Procedure | Stop if |
| --- | --- | --- |
| Staged files | `node scripts/open-source/hygiene.mjs` and `git diff --cached --check` | A credential, personal path, local data, wrong example command or unintended file is present. Review content and history separately. |
| New npm app | `npm run test:framework` before installing lab dependencies | An install hook, lab repository, example service or UI framework is required to initialize and check a local workflow. |
| Candidate ZIP | `npm run review:candidate` after committing the reviewed inputs | Selected source, licensing, frozen trials, repacked npm bytes or the independently tested app differ. Compare the adjacent inventory and SHA-256. |
| Photo-free companion | After browser setup run `KKWARI_CLUB_E2E=1 python3 scripts/open-source/test_club_source.py` | The paired ZIPs fail to build in isolation or produce different Worker and server results. |
| Browser and service | `npm ci --ignore-scripts`, Playwright browser installation, `npm run test:framework:web` and `npm run test:club` | A closed panel can write, a local review sends a request or stored results disagree with the intended workflow. Repeat on each supported engine before a release. |
| Research | `npm run test:evidence` and `node experiments/authoring/report.mjs --costs` | A first failure, revision, setup cost or disfavored result disappears. This step reads records. [Replay edits](../../experiments/authoring/README.md) and [orders](../../experiments/approval/README.md) separately. |
| Guides and examples | `npm run test:brand`, `node --test docs/site/test/*.test.mjs`, `node docs/site/test/browser.mjs` and `npm run test:examples` | The translated commands disagree, an offline link fails, or a page shows the wrong value even when the engine passes. |
| Shared engine and lab | `npm run verify` and [cross-browser checks](../../evidence/framework/v0.4/README.md) | Native and Wasm diverge or the older lab regresses. Record the specific platforms tested. |
| Two client builds | When builds differ, run the [four combinations](../../evidence/framework/v0.4/README.md) with `node scripts/club/build-pair.mjs "$APP" "$OTHER/dist/kkwari"` | A complete build fails, or a mismatched Wasm starts a workflow or sends an API request after login. |
| Exact files for review | `npm run review:checkout`, `npm run review:source`, `npm run review:components` and `python3 scripts/open-source/inventory.py --output dist/open-source` | A ZIP includes unrelated files or generated state, or its example, dependency or media inventory no longer matches. |

## Decisions still reserved to the project owner

- [ ] Approve the exact set of files and the revision to post. Check authorship, third-party terms, modifications, transitive dependency notices, project naming and any separate artwork or logo rights. [MIT](../../LICENSE) covers original work for which the project has the rights. Review [third-party material](../../THIRD_PARTY.md) for each artifact separately.
- [ ] Confirm a private reporting channel and an alternate contact. Test that reports reach the intended recipients. State supported versions and response expectations in [Security](../../SECURITY.md) and [Conduct](../../CODE_OF_CONDUCT.md). Keep external submissions closed until [contribution terms](../../CONTRIBUTING.md) and maintainers are confirmed.
- [x] Start the public repository from a reviewed source snapshot. Keep prior branches, tags and development history local.
- [ ] Approve any site, binary or registry release separately. Check the real destination, account, ownership, package name, release protections, support and rollback plan. The root, library and example npm manifests keep `private: true`. Rust manifests disable publication.

Keep the release decision beside its revision, file inventories, checksums, owner sign-off and known exceptions. A successful local run cannot authorize posting. Production reliability, long-term AI outcomes, real device coverage and indexing have separate evidence requirements.
