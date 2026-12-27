# kkwari changes

[한국어 이행 가이드](docs/kkwari/rename.ko.md) · [Start here](README.md) · [Examples](examples/README.md) · [Review status](docs/open-source/README.md)

## 0.4.0 · first public source snapshot

- [Open the same workflow from several panels](docs/framework/flows.md). Use `app.flows.<id>.attach()` when an action belongs to a screen. Call `detach()` to expire saved actions, even if a second panel can still submit. Commands accepted earlier can complete.
- [Use an existing public JSON endpoint](docs/framework/rest.md) through `engine/reads.json`. Keep authentication, writes and live streams in the [session host](packages/kkwari/HOST.md). [JSON Lines and MCP](docs/framework/headless.md) each run an independent, public, local workflow.
- Rebuild the entire browser directory. If you have an earlier private 0.4.0 tarball, use a fresh installation path and verify the lockfile integrity. The CLI leaves React and Vue to the consuming app. Import the adapters only when the required library is installed.
- Compare the [source candidate and optional Print Club companion](docs/open-source/checklist.md) with the [verified application](evidence/framework/v0.4/README.md). Both source archives exclude photographs, history and prebuilt binaries. [MIT](LICENSE) covers original work within the project's rights. The source is public. No registry package or prebuilt release is available.
- [Trace the original question](docs/research/README.md) through 28 authoring tasks, eight paired integrations and eight more tasks on late approvals. Count preparation time separately. It changed which solution took less time on the policy task.

## 0.3.1 · authenticated Worker host for private review

- Declare a same-origin service and per-workflow permissions in `engine/host.json`. The CLI checks configured entries, grants, refresh actions and independent views. Existing public apps keep their startup path.
- Use the same controller for local transitions, HTTP or WebSocket commands and changes delivered over WebSocket or SSE. The Worker rechecks the session on reconnect. A denied session retires its workflows together.
- The optional connection reader reports `online`, `reconnecting` or `delayed` per followed workflow. Show the last verified values with a warning when reads fall behind, even if the socket is open.
- Print Club binds logout to the session that requested it. A late reply leaves a newer login intact. See the [independent install and browser checks](docs/framework/host-validation.md) for this and the lost-order tests.
- Read the [protocol](packages/kkwari/HOST.md), try [Print Club](examples/club/README.md) or open the [bilingual site](docs/site/index.html). The sample server and UI stay outside the npm archive.
- Rebuild and deploy the full browser directory together. Earlier artifacts can contain the same Wasm with a different runtime or session configuration. The current SDK checks the build identity as well as Wasm bytes.

## 0.3.0 · framework package for private review

- Install the packed development tool in a separate npm app. The installed CLI creates an empty Cargo project, checks individual rules and builds a typed browser controller. No npm registry or crates.io release has been made.
- [Change a rule](docs/framework/booklet.md) in an app you own. The CLI checks workflow and local Cargo inputs by content. See [input tracking](docs/framework/README.md#keep-checks-reproducible) when updating a previous review copy. New apps use smaller development and release profiles.
- A browser build needs an entry action and a view check for a public caller without extra grants in every feature. Native tests can also exercise private workflows. The default browser host supports local commands and public HTTP reads. The Folio host supplies the separate signed-in and real-time examples.
- Try [Shared counter](examples/renderers/README.md) to use the same controller from React, Vue and the DOM. The package leaves existing UI dependencies in place. The adapters need React 18+ and Vue 3.3+ in the 3.x line respectively.
- Keep the Rust engine and protocol at their existing versions. The new npm version describes the installation, generated entry point, optional React and Vue adapters and Node API. The repository launcher and the Folio kit retain their 0.2 interfaces.
- Try [Print bench](examples/standalone/README.md) to replace an active view during a real HTTP request. See [framework boundaries and verification](docs/framework/README.md) before choosing the package for a project.
- The primary README is now in English. The [Korean guide](README.ko.md) follows the same install and browser flow. The [Folio walkthrough](docs/kkwari/folio.md) covers the separate demo workspace.

## 0.2.0 · local review candidate

The framework is now **kkwari**. Folio is the example application. This repository contains source and local build commands. No npm or Cargo package has been published. External contributions and redistribution are pending approval.

Read the [0.2 verification notes (Korean)](docs/client/kkwari-release.ko.md) for compatibility, observed failures, performance and coverage. Check the included observations with `npm run evidence:check`.

### Start and extend the client

- Run `node examples/quickstart/verify.mjs` to exercise a quote, a vote, denial, a lost reply and an MCP client. Use `npm run example:practice` to change a booklet limit and observe a failure before the fix in a disposable copy.
- Try `npm run example:order` to mount a detachable order summary on the same client as the live room. The [sample](examples/order/README.md) keeps actions and values in one frame and leaves workflow decisions to the Rust engine.
- Add a browser binding in [client/registration.mjs](client/registration.mjs). The build checks the binding against the compiled Rust catalogue. A client registration cannot add a server route or grant access.
- Use `npm run review:source` for the small, headless review and `npm run review:checkout` for the complete development tree. Both read a Git commit. The browser kit created by `npm run pack:client` contains a local Go executable for the build machine.

### Migration from Relay

Use `./kkwari`, `/assets/kkwari.js`, `startKkwari`, `KkwariError` and `useKkwari`. Upgrade the site, Worker, Wasm and types together. In the full tree the legacy `relay` launcher and legacy browser module paths refer to the same 0.2 implementation. Opening both entry points still permits only one owner per document. The small review ZIP only ships `./kkwari`.

- **Changed** — `error.name` is now `KkwariError` even with the old import. Use `error.code` to handle a failure. Direct Rust package and binary names, generated archive names and MCP server names have changed. See the [migration table](docs/kkwari/rename.ko.md).
- **Configuration** — prefer `KKWARI_*`. For supported legacy settings, conflicting values stop execution. Use exactly one prefix for a publication endpoint and its token. Local checks do not need either.
- **Preserved** — command IDs, capabilities, public fields, the existing wire identifiers and the local demo store location. A tab owns its running workflows. Closing the tab discards that state. The backend retains confirmed writes.

## 0.1 · Relay integration baseline

`relay-client-integrated-1` (`d37f3a0`) identifies the earlier implementation and the evidence reviewed at that point. See the [integration notes](docs/client/release.ko.md) for the subscription-order fixes, an actual reconnect and the distinction between the current view and an individual command's receipt.
