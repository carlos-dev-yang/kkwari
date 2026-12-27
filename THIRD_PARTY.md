# Dependencies and artwork

The [MIT license](LICENSE) covers the original kkwari code. Dependencies retain their own licenses.

- [Cargo.lock](Cargo.lock) lists Rust dependencies used by the engine and compiler.
- [package-lock.json](package-lock.json) records development and browser test dependencies. Apps using the optional React or Vue adapters install their own UI libraries.
- [Print Club](examples/club/server/go.mod) uses Gorilla WebSocket in its local Go service.

The [wordmark and tab icon](docs/brand/README.md) are original SVG paths. The [site illustration](docs/site/assets/physalis.webp) and [Print Club poster](examples/club/web/prints.webp) were generated for the project and converted to WebP. They stay in the site and the example respectively. The npm package contains neither image.
