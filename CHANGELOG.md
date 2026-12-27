# Changelog

## 0.1.0

- Build the [CLI and SDK](docs/framework/README.md) from a Git checkout. Install the package in an npm app and keep the Rust rules, contracts and cases in that app.
- Use `kkwari check` for native scenarios and `kkwari build` to verify the Wasm output and generate browser types.
- Share one workflow across screens. [Detaching a screen](docs/framework/flows.md) expires its actions while an accepted submission can finish.
- Run public local workflows through the [CLI and MCP](docs/framework/headless.md). See the [examples](examples/README.md) for HTTP reads, optional UI bindings and a local authenticated service.
