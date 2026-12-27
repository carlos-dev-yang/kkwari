// Only the combined lab engine goes through Binaryen. Per-feature checks,
// packages and native serving do not require this extra pass.
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, existsSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
const flags = [
  '--enable-bulk-memory',
  '--enable-bulk-memory-opt',
  '--enable-nontrapping-float-to-int',
  '--enable-sign-ext',
  '--enable-mutable-globals',
  '--enable-multivalue',
  '--enable-reference-types',
  '-Oz',
  '--merge-similar-functions',
]
const digest = (...inputs) => inputs.reduce((h, input) => h.update(input), createHash('sha256')).digest('hex')

export function compactWasm(input, cache = 'target/kkwari-opt') {
  const tool = createRequire(import.meta.url).resolve('binaryen/bin/wasm-opt')
  const key = digest(readFileSync(tool), JSON.stringify(flags), input)
  const output = join(cache, key + '.wasm')
  const started = performance.now()
  if (existsSync(output)) {
    const bytes = readFileSync(output)
    if (bytes.length >= 32 && digest(bytes.subarray(32)) === bytes.subarray(0, 32).toString('hex')) {
      console.error('kkwari build wasm-opt cached', Math.round(performance.now() - started) + ' ms')
      return bytes.subarray(32)
    }
  }
  mkdirSync(cache, { recursive: true })
  const tmp = mkdtempSync(join(cache, 'build-'))
  try {
    const src = join(tmp, 'raw.wasm'),
      dst = join(tmp, 'compact.wasm')
    writeFileSync(src, input)
    execFileSync(process.execPath, [tool, ...flags, src, '-o', dst], {
      stdio: ['ignore', 'ignore', 'inherit'],
    })
    const result = readFileSync(dst)
    if (!WebAssembly.validate(result)) throw Error('WASM_OPT_INVALID')
    writeFileSync(dst, Buffer.concat([Buffer.from(digest(result), 'hex'), result]))
    renameSync(dst, output)
    console.error(
      'kkwari build wasm-opt',
      input.length,
      '->',
      result.length,
      Math.round(performance.now() - started) + ' ms',
    )
    return result
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}
