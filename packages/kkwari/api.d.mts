/** Paths are relative to the caller's working directory unless noted otherwise. */
export interface BuildOptions {
  readonly project?: string
  /** Independent directory of JSON cases, resolved inside the project or by absolute path. */
  readonly against?: string
  readonly brief?: boolean
}
export type CheckOptions = Omit<BuildOptions, 'against'> &
  (
    | { readonly feature?: string; readonly against?: string; readonly case?: never }
    | { readonly feature: string; readonly case: string; readonly against?: never }
  )
interface Summary {
  readonly cases: number
  /** Completed scenario comparisons, one per case and engine target. */
  readonly runs: number
  readonly effects: number
  readonly elapsedMs: number
  readonly reports?: readonly Readonly<Record<string, unknown>>[]
}
export interface Failure extends Summary {
  readonly ok: false
  readonly error: {
    readonly code: string
    readonly file?: string
    readonly path?: string
    readonly detail?: string
    readonly line?: number
    readonly column?: number
    readonly help?: string
    readonly expected?: unknown
    readonly actual?: unknown
  }
  readonly repro?: string
  readonly reproArgs?: readonly string[]
}
export interface Verified extends Summary {
  readonly ok: true
  readonly modules: readonly string[]
  readonly viewChecks: number
  readonly commands: number
  readonly nativeMs: number
  readonly rebuilt: boolean
}
export interface Built extends Verified {
  readonly changed: boolean
  readonly requiresEndpoint: boolean
  readonly hosted?: readonly string[]
  readonly entry: 'dist/kkwari/index.mjs'
  readonly types: 'dist/kkwari/index.d.mts'
  readonly wasmBytes: number
  readonly wasmSha256: string
  readonly wasmMs: number
  readonly wireId: string
}
export function check(options?: CheckOptions): Promise<Verified | Failure>
export function build(options?: BuildOptions): Promise<Built | Failure>
