// The default evidence follows the default product. Retain the explicit
// directory form for optional full host runs, including dist/evidence.
if (process.argv.length === 2) {
  await import('./client/evidence.mjs')
} else {
  process.argv.splice(2, 0, '--check')
  await import('./evidence.mjs')
}
