# Questions and changes

Ask in [GitHub Issues](https://github.com/carlos-dev-yang/kkwari/issues) in English or Korean. If something failed, a command, the expected result and what you saw are helpful. Use made-up data and keep [security details](SECURITY.md) private. [Be respectful](CODE_OF_CONDUCT.md).

For a code change, start with a failing case and keep it as a regression test. Follow the [setup guide](docs/framework/README.md) and run `npm run check`. For browser or example changes, install the development dependencies with `npm ci`, run `npx playwright install chromium` and use `npm run verify`. The full check includes the [local Go example](examples/club/README.md).
