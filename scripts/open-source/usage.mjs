export const help = `kkwari (꽈리) · source review

  node examples/quickstart/verify.mjs        Run the five introductory checks
  node examples/quickstart/practice.mjs      Change a booklet limit in a temporary copy
  ./kkwari context vote --case lost          Read one workflow before building
  ./kkwari check vote --case denied --brief  Check a single refusal
  ./kkwari check vote --against examples/quickstart/cases --brief
  ./kkwari local vote replay lost --json     Inspect the sequence of requests
  ./kkwari view vote --check                 Compare projected fields and actions
  ./kkwari view edition --lang en --mcp      Run the local controller over stdio
  ./kkwari local edition run edition.quote '{"copies":101,"inks":2}'
  ./kkwari new tally                         Create a local module
  ./kkwari new stock --api                   Create a module with a fixture
  ./kkwari check --brief                     Check all native workflows
  ./kkwari pack edition                      Verify and build a Wasm package
  npm run examples                           Build and import static Wasm examples
  npm run verify                             Check this source kit and its examples

Use a fresh working directory for generated modules. See README.md for scope.
`
