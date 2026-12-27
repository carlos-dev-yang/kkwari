# Change a rule in an installed app

[한국어](booklet.ko.md) · [Framework guide](README.md) · [Original feature](../../examples/quickstart/booklet/)

A print shop replaces its 48-page binder with a 40-page model. A rejected job must leave the last valid plan on screen. No view should need to know what the new machine can do.

## Bring your own workflow

Start in the full development checkout with the [setup tools](README.md#install-once). This creates a disposable npm app in a new directory. The package supplies no booklet code. Copy the shop’s complete workflow into the app once. Keep using the same terminal.

```sh
npm run pack:framework
KIT="$PWD"
APP="$(mktemp -d)/print-shop"
mkdir -p "$APP/vendor"
cp "$KIT/dist/framework/kkwari-0.4.0.tgz" "$APP/vendor/"
cd "$APP"
npm init -y
npm install --save-dev --offline --ignore-scripts --no-audit ./vendor/kkwari-0.4.0.tgz
./node_modules/.bin/kkwari init
cp -R "$KIT/examples/quickstart/booklet" engine/features/
./node_modules/.bin/kkwari context booklet --case reject
./node_modules/.bin/kkwari check booklet --brief
```

Look for two cases, six comparisons and one view check. One sheet has four page faces, so 14 pages take four sheets with two blank faces. The other case checks the old 48-page limit. `views.json` permits `sheets`, `blanks` and `booklet.plan`.

## Specify the new result first

Replace **only the copy** of `engine/features/booklet/cases/reject.json` under `$APP`. Forty pages need ten sheets. A refusal at 41 must preserve those ten sheets and the action that can submit a corrected plan.

```json
{
  "name": "A binder rated for 40 pages keeps the last valid job",
  "scope": "public",
  "steps": [
    { "action": "booklet.plan", "input": { "pages": 40 } },
    { "action": "booklet.plan", "input": { "pages": 41 }, "reject": "INVALID_INPUT" }
  ],
  "expect": {
    "phases": ["blank", "planned", "planned"],
    "effects": [],
    "layout": { "sheets": 10, "blanks": 0 },
    "actions": ["booklet.plan"]
  }
}
```

```sh
./node_modules/.bin/kkwari check booklet --case reject --brief
```

Expect exit code 1, `CASE_MISMATCH` and `$.steps[1].reject`. The old policy accepts the second job. Keep this failing example. If it passes, check the current directory and the rule you copied.

## Change one line and verify

In `engine/features/booklet/mod.rs` change `if pages > 48 {` to `if pages > 40 {`. The contract accepts page counts from 1 to 64 for evaluation. Machine capacity is a decision in Rust. The request shape, visible columns and action stay the same.

```sh
./node_modules/.bin/kkwari check booklet --brief
rustup target add wasm32-unknown-unknown
./node_modules/.bin/kkwari build --brief
```

For the single-feature app expect six native comparisons, then twelve native and Wasm comparisons and two view checks in the build. For a screen, take the `booklet.plan` offer from `state.booklet.actions` and send it with `{ pages: 14 }`. Render the returned state through a subscription. A rejection must not erase the most recent valid plan.

The [installed consumer test](../../packages/kkwari/test/consumer.mjs) applies the same rule change alongside two other features. It verifies that a failed build leaves the previous output in place, and a corrected build changes the Wasm while keeping the public type declarations and wire identity stable.
