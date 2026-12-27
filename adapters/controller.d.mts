// The same immutable controller API backs the generated application and the reference app.
// This module is types only. No transport or browser implementation is loaded.
export type Value = string | boolean | number | null | readonly Value[] | Fields
export type Fields = { readonly [name: string]: Value }
export interface Column {
  readonly name: string
  readonly label: string
  readonly unit: string
  readonly columns?: readonly Column[]
}
// The owner checks reference identity. A matching string is insufficient.
declare const issued: unique symbol
export interface Offer {
  readonly [issued]: true
  readonly action: string
  readonly access: 'local' | 'read' | 'write'
  readonly description?: string
  readonly inputSchema?: Fields
}
export interface View {
  readonly protocol: 'relay.view/1'
  readonly lang: 'ko' | 'en'
  readonly revision: string
  readonly busy: boolean
  readonly code?: string
  readonly columns: readonly Column[]
  readonly rows: readonly Fields[]
  readonly actions: readonly Offer[]
}
// Only a current snapshot offers executable actions. Do not feed a historical
// result back into the renderer, even if the wire also contains its descriptors.
export type Receipt = Omit<View, 'actions' | 'busy'> & { readonly busy: false }
export interface Lifetime {
  readonly signal?: AbortSignal
}
// A callback contextualized as returning void can also be async. Infer the
// actual result and exclude even a single thenable branch of a union.
type Sync<R> = R & ([Extract<R, { then: (...args: never[]) => unknown }>] extends [never] ? unknown : never)
// Value is already recursively readonly. Stop there to avoid expanding its
// recursive union, and preserve the call signatures of projected actions.
type Selection<T> = [Value] extends [T]
  ? T
  : T extends (...args: never[]) => unknown ? T : { readonly [K in keyof T]: Selection<T[K]> }
export interface Reader<T> {
  readonly getSnapshot: () => T
  readonly getServerSnapshot: () => T
  readonly subscribe: (notify: () => void) => () => void
  /** Immediate synchronous observation. Use watchLatest for asynchronous preparation. */
  readonly watch: <R>(observe: (snapshot: T) => Sync<R>, lifetime?: Lifetime) => () => void
  /** Clear synchronously on replacement or teardown. Deliver only the current prepared result. */
  readonly watchLatest: <P, R>(
    prepare: (snapshot: Exclude<T, undefined>, signal: AbortSignal) => P,
    render: (result: Awaited<P> | undefined) => Sync<R>,
    lifetime?: Lifetime,
  ) => () => void
  readonly changes: (lifetime?: Lifetime) => AsyncIterableIterator<T>
}
export interface Controller<T = View> extends Reader<T> {
  readonly select: <S>(pick: (snapshot: T) => Sync<S>) => Reader<Selection<S> | undefined>
  /** The submitted frame is still the latest for its issuing task. */
  readonly isCurrent: (receipt: Receipt) => boolean
  readonly send: (offer: Offer, input?: Fields | FormData) => Promise<Receipt>
}
export interface Owner<T = View> {
  readonly controller: Controller<T>
  readonly close: () => void | Promise<void>
}

// Keep the nominal symbol private, even in a declaration module.
export {}
