import { execFileSync, spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { nativeBinary, application } from './locations.mjs'
import { KkwariError } from '../runtime/host.mjs'
import { wasmCore } from '../runtime/wasm.mjs'
import { InvalidDocument } from './guard.mjs'

export const manifest = JSON.parse(execFileSync(nativeBinary(), ['--describe'], { maxBuffer: 32 * 1024 * 1024 }))
export const active = manifest.profiles[0].profile
// Keep only declared workflow output when comparing scenario observations.
export const common = (view) => project(view, manifest.outputSchema)

function project(value, schema) {
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new KkwariError('INVALID_OUTPUT')
    const out = {}
    for (const key of schema.required) if (!Object.hasOwn(value, key)) throw new KkwariError('INVALID_OUTPUT')
    for (const key of Object.keys(value)) {
      if (Object.hasOwn(schema.properties, key)) out[key] = project(value[key], schema.properties[key])
    }
    return out
  }
  if (schema.type === 'array') {
    if (!Array.isArray(value)) throw new KkwariError('INVALID_OUTPUT')
    return value.map((item) => project(item, schema.items))
  }
  if (schema.type === 'integer' ? !Number.isSafeInteger(value) : typeof value !== schema.type) {
    throw new KkwariError('INVALID_OUTPUT')
  }
  return value
}

const nativeCodecs = new Set([
  'json', 'form', 'view.open', 'view.send', 'stream.send', 'mcp.rejected_id',
])

// A process has many independent engine slots. Never mix their frames.
export function nativePool() {
  // A stdio tool may be driving an application panic with private inputs.
  // Its caller can see only the framed error, never native stderr.
  const child = spawn(nativeBinary(), [], { stdio: ['pipe', 'pipe', application.quiet ? 'ignore' : 'inherit'] })
  const pending = []
  let stopped = false
  let id = 0
  const stoppedError = new KkwariError('ENGINE_STOPPED')
  function fail() {
    stopped = true
    for (const call of pending.splice(0)) call.reject(stoppedError)
  }
  child.once('error', fail)
  child.once('exit', fail)
  child.stdin.on('error', fail)
  const output = createInterface({ input: child.stdout })
  output.on('line', (line) => {
    const call = pending.shift()
    if (!call) return
    try {
      call.resolve(JSON.parse(line))
    } catch {
      call.reject(new KkwariError('INVALID_RESPONSE'))
    }
  })
  return {
    create() {
      const slot = ++id
      let closed = false
      const send = (line) =>
        new Promise((resolve, reject) => {
          if (closed || stopped) return reject(stoppedError)
          pending.push({ resolve, reject })
          child.stdin.write(line)
        })
      const exchange = (event) => send(slot + '\t' + JSON.stringify(event) + '\n')
      return {
        exchange,
        async decode(mode, bytes) {
          if (!nativeCodecs.has(mode)) throw new KkwariError('INVALID_INPUT')
          let raw = bytes
          if (typeof bytes !== 'string') {
            try {
              raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
            } catch {
              throw new InvalidDocument({
                code: 'INVALID_JSON',
                path: '$',
                expected: 'UTF-8 JSON',
                actual: 'invalid',
              })
            }
          }
          const { value, error } = await send('!' + mode + '\t' + JSON.stringify(raw) + '\n')
          if (error) throw new InvalidDocument(error)
          return value
        },
        async close() {
          if (closed || stopped) return
          const ack = exchange({ type: 'close' })
          closed = true
          await ack
        },
      }
    },
    close() {
      child.stdin.end()
      fail()
    },
  }
}

export function engines({ wasmModule } = {}) {
  let pool
  return {
    create(target) {
      if (target === 'native') return (pool ??= nativePool()).create()
      if (target !== 'wasm' || !wasmModule) throw new KkwariError('UNKNOWN_TARGET')
      return wasmCore(wasmModule)
    },
    close() {
      pool?.close()
    },
  }
}
