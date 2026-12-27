// Raw bytes in, Rust-authorized JSON out. Never parse untrusted text here.
import { assertWire } from '../runtime/host.mjs'
import { execFileSync } from 'node:child_process'
import { root, local, nativeBinary } from './locations.mjs'
import { readFileSync } from 'node:fs'

const dir = root
let port
export class InvalidDocument extends Error {
  constructor(diagnostic) {
    super(diagnostic.code + ' at ' + diagnostic.path)
    this.code = diagnostic.code
    this.diagnostic = diagnostic
  }
}

// Short-lived cache populated only by an offline CLI verification. Each exact byte sequence is
// validated by Rust. Reparse the answer to avoid sharing mutable objects.
const prepared = new Map()
const keyFor = (mode, b) => mode + ':' + Buffer.from(b).toString('base64')
export function prepare(items) {
  const batch = new Map()
  let size = 0
  const flush = () => {
    if (!batch.size) return
    const stdout = execFileSync(nativeBinary(), ['--guard', '--batch'], {
      input: Buffer.concat([...batch.values()]),
      maxBuffer: 16 * 1024 * 1024,
      encoding: 'utf8',
    })
    const lines = stdout.trimEnd().split('\n')
    if (lines.length !== batch.size) throw new Error('Incomplete validation')
    let i = 0
    for (const key of batch.keys()) prepared.set(key, lines[i++])
    batch.clear()
    size = 0
  }
  for (const [mode, raw] of items) {
    const bytes = Buffer.from(raw).subarray(0, 524289)
    const key = keyFor(mode, bytes)
    if (prepared.has(key) || batch.has(key)) continue
    const data = Buffer.concat([Buffer.from(mode + '\n'), bytes])
    const header = Buffer.alloc(4)
    header.writeUInt32BE(data.length)
    batch.set(key, Buffer.concat([header, data]))
    size += data.length
    if (size >= 2 ** 20) flush()
  }
  flush()
}

export function validate(mode, raw, target = local() ? 'native' : 'wasm') {
  const bytes = typeof raw === 'string' ? Buffer.from(raw) : raw
  if (!(bytes instanceof Uint8Array)) throw new TypeError('Raw JSON bytes required')
  let result
  if (target === 'native') {
    const cached = prepared.size ? prepared.get(keyFor(mode, bytes.subarray(0, 524289))) : undefined
    const line =
      cached ??
      execFileSync(nativeBinary(), ['--guard', mode], {
        input: bytes.subarray(0, 524289),
        maxBuffer: 2 ** 22,
        encoding: 'utf8',
      })
    if (
      local() &&
      !cached &&
      ['stats', 'scope', 'effect'].includes(mode) &&
      bytes.length <= 4096 &&
      prepared.size < 8192
    )
      prepared.set(keyFor(mode, bytes), line)
    result = JSON.parse(line)
  } else {
    port ??= new WebAssembly.Instance(new WebAssembly.Module(readFileSync(dir + 'dist/guard.wasm'))).exports
    const input = Buffer.concat([Buffer.from(mode + '\n'), bytes.subarray(0, 524289)])
    const address = port.reserve(input.length)
    if (!address) throw new RangeError('Validation limit')
    new Uint8Array(port.memory.buffer, address, input.length).set(input)
    const ptr = port.exchange()
    result = JSON.parse(Buffer.from(port.memory.buffer, ptr, port.length()).toString('utf8'))
  }
  if (result.error) throw new InvalidDocument(result.error)
  return result.value
}

export function checked(mode, value) {
  assertWire(value)
  return validate(mode, JSON.stringify(value))
}
