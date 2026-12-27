// Composition-only API. Screens receive the existing Controller<T> or Reader<T>.
import type { Controller, Lifetime, Options, Owner, StreamOwner, Transport, View } from '../adapters/kkwari-stream.mjs'
import type { Guidance } from '../adapters/recovery.mjs'
import type { screens, Shapes, Queries, RoomSlot } from './contracts.mjs'
export type { Controller, Reader, View, Offer, Receipt } from '../adapters/kkwari-stream.mjs'

export const direct: true
export const guidance: Guidance
/** @internal Slot names only, including after the owned session ends. */
export function readerSlots(controller: { getSnapshot(): object }): readonly string[]
export type Slot = keyof Shapes
type Gallery = { [K in Slot]: (typeof screens)[K]['module'] extends 'gallery' ? K : never }[Slot]
type Section = Exclude<Slot, Gallery>
export type Row<K extends Slot> = Shapes[K]['row']
export type Rows<K extends Slot> = (typeof screens)[K]['repeated'] extends true
  ? readonly Row<K>[]
  : readonly [] | readonly [Row<K>]
// Compile-time identities only. The Worker never sends a grant map to the UI.
declare const slot: unique symbol
export type TaskView<K extends Slot> = Omit<View, 'rows'> & {
  readonly [slot]: K
  readonly rows: Rows<K>
}
export type AppView<K extends Slot = RoomSlot> = { readonly [S in K]?: TaskView<S> }
// keyof on a union would only inspect the keys shared by all alternatives.
type Extra<T, Schema> = T extends unknown ? Exclude<keyof T, keyof Schema> : never
export type Exact<T, Schema> = T & Record<Extra<T, Schema>, never>
// The port supplies the first cursor when input is omitted. An explicit
// request must contain exactly the compiled input, including via a variable.
type Query<Q> = Q extends { input: infer I; result: infer R }
  ? <A extends [input?: I, options?: Lifetime]>(
      ...args: A & [input?: Exact<A[0], I>, options?: Exact<A[1], Lifetime>]
    ) => Promise<R>
  : never
type Methods<T> = { readonly [A in keyof T]: Query<T[A]> }
export type QueryAccess<K extends string> = [Extract<K, keyof Queries>] extends [never]
  ? {}
  : { readonly query: Methods<Queries[Extract<K, keyof Queries>]> }
type BrowserOwner<T, K extends string> = Omit<Owner<T>, 'controller'> & {
  readonly controller: Controller<T> & QueryAccess<K>
}
export type AppOwner<K extends string, Bound extends K = K> = BrowserOwner<{
  readonly [S in K]?: S extends Bound & Slot ? TaskView<S> : View
}, Bound>
export type AppController<K extends Slot> = AppOwner<K>['controller']
// A standalone base is one choice. An app opens all its named tasks.
type TaskOwner<K extends Slot> = Omit<StreamOwner, 'controller'> &
  BrowserOwner<TaskView<K>, [K] extends [keyof Queries] ? K : never> & {
  readonly [slot]: K
}
type Task<K extends Slot> = Pick<Options, 'signal' | 'trace' | 'onObservers'> & {
  readonly base: `/${K}`
  readonly transport: Transport
  readonly actor?: never
  readonly engine?: never
  readonly grants?: never
  readonly selectable?: never
}
export interface GalleryOwner<K extends Gallery = Gallery> extends TaskOwner<K> {
  readonly switchTransport: (next: Transport) => Promise<void>
}
export function openTask<K extends Section>(options: Task<K>): Promise<TaskOwner<K>>
export function openGallery<K extends Gallery>(options: Task<K>): Promise<GalleryOwner<K>>

type MaybePromise<T> = T | Promise<T>
type AppOptions = Pick<Options, 'signal' | 'onObservers'>
type Opener<T> = (signal: AbortSignal) => MaybePromise<T>
export function openApp<K extends string>(
  openers: { readonly [S in K]: Opener<S extends Slot ? TaskOwner<S> : Owner> },
  lifetime?: AppOptions,
): Promise<AppOwner<K>>
// A mixed composition keeps only the slots whose opener guarantees the
// corresponding browser owner. A shared name alone grants no capabilities.
type Openers<K extends string> = {
  readonly [S in K]: Opener<Owner & { readonly [slot]?: S extends Slot ? S : Slot }>
}
type Bound<K extends string, F extends Openers<K>> = {
  [S in Extract<K, Slot>]: Awaited<ReturnType<F[S]>> extends TaskOwner<S> ? S : never
}[Extract<K, Slot>]
export function openApp<K extends string, F extends Openers<K> = Openers<K>>(
  openers: Openers<K> & F,
  lifetime?: AppOptions,
): Promise<AppOwner<K, Bound<K, F>>>

type Account = { readonly name: string; readonly label: string; readonly url: string }
type Identity = {
  readonly actor: string
  readonly accounts: readonly Account[]
  readonly links: readonly (Account & { readonly page: 'vote' | 'host' | 'wall' })[]
}
type Diagnostic =
  | { type: 'terminal'; code: string }
  | { type: 'command'; key: Slot; action: string }
  | ({ tab: string } & (
      | { type: 'ready'; identity: Identity }
      | {
          type: 'compile'
          id: string
          source: 'slot' | 'fetch'
          readyMs: number
          wire: number | null
          decoded: number | null
        }
      | { type: 'instance'; id: string; initMs: number }
      | { type: 'network'; topic: string; status: 'retry' | 'live' | 'refresh'; transport: Transport }
      | { type: 'io'; kind: 'http' | 'ws' | 'open'; path: string; method: string }
    ))
type Observe = (event: Readonly<Diagnostic>) => void
export function launch(screen: 'room' | Slot, observe: Observe): Promise<Identity>
export function connectTab(
  worker: Worker,
  observe?: Observe,
): {
  readonly ready: Promise<Identity>
  readonly open: <K extends Slot>(options: Task<K>) => Promise<TaskOwner<K>>
  readonly close: () => void
}
