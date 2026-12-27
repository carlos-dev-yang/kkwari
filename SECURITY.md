# Reporting security issues in kkwari

This source review has no supported production release. Use isolated synthetic data. Local fixtures, grants and example accounts illustrate behavior. Every service must still authenticate callers, enforce authorization, validate the current version and prevent duplicate writes.

For Print Club, use the loopback service and synthetic accounts. Keep the login codes printed at startup, session cookies and database private. A local demo session is unsuitable for production. The server must bind each effect to the authenticated identity, check permissions and enforce write preconditions even if a browser has already done so. Never put a credential in a contract, Wasm binary or public folder.

## Report privately

- A reporting contact, backup and confidential intake have not been confirmed. The project has no supported production release.
- If you received a private invitation, ask the sender for a confidential channel without describing the issue. If no secure route is available, wait to share details until one is confirmed.
- Keep suspected vulnerabilities, tokens, personal data, real receipts and production traces out of public issues, discussions, pull requests and public logs.

Include the revision, operating system, affected module, minimal synthetic case and expected versus observed access or state. Describe impact without real credentials. State whether a service received an unexpected request or a field became visible.

A maintainer should reproduce in isolation, limit access to the report, coordinate a fix and regression test, then agree on disclosure with the reporter. Before opening the project, the owners must publish the supported versions and verified private contacts and test receipt and notifications. A public support window and response times have not been established.
