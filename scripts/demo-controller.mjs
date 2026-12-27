// A fresh checkout needs only native Rust and the locked npm dependencies.
import { compile } from './compile.mjs'
compile(undefined, performance.now(), { publication: true })
const { startDemo } = await import('../examples/readers/demo.mjs')
await startDemo()
