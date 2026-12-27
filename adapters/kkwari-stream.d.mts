export const streamProtocol: 'relay.stream/2'
export const viewProtocol: 'relay.view/1'
export class KkwariError extends Error {
  constructor(code: string)
  static readonly name: 'KkwariError'
  readonly name: 'KkwariError'
  readonly code: string
  readonly path?: string
}
export { KkwariError as RelayError }
import type { Fields, Lifetime, Offer, Owner, Reader, Receipt, View, Controller } from './controller.mjs'
export type { Value, Fields, Column, Offer, View, Receipt, Lifetime, Reader, Controller, Owner } from './controller.mjs'
export interface StreamOwner extends Owner {
  readonly inspect: () => {
    readonly generation: number
    readonly seq: number
    readonly observers: number
    readonly connected: boolean
    readonly pending: boolean
  }
}
export type Transport = 'ws' | 'sse'
export interface Trace {
  readonly kind: 'view' | 'result' | 'rejected' | 'retry' | 'send' | 'end'
  readonly generation: number
  readonly seq?: number
  readonly source?: number
  readonly call?: number
  readonly settles?: number
  readonly action?: string
  readonly wait?: number
  readonly busy?: boolean
  readonly at?: number
  readonly code?: string
}
export interface Options extends Lifetime {
  readonly onObservers?: (size: number) => void
  readonly trace?: (item: Trace) => void
  readonly retries?: number
  readonly backoff?: number
  readonly timeout?: number
  readonly idle?: number
}
export interface Endpoint extends Options {
  readonly base?: '' | `/${string}`
  readonly transport?: Transport
}
export function openStream(options?: Endpoint): Promise<StreamOwner>
export function openWorkerStream(
  options: Endpoint & { readonly entry: string | URL; readonly base: `/${string}` },
): Promise<StreamOwner>
export interface Sink {
  readonly signal: AbortSignal
  readonly packet: (raw: string, eventId?: string) => void
  readonly disconnect: (code?: string) => void
}
export type Connect = (sink: Sink) => (raw: string, id: string) => void | Promise<void>
export function openRealtime(options: Options & { readonly connect: Connect }): Promise<StreamOwner>
export function openApp<K extends string>(
  openers: Readonly<Record<K, (signal: AbortSignal) => Owner | Promise<Owner>>>,
  lifetime?: Lifetime & { readonly onObservers?: (count: number) => void },
): Promise<Owner<Readonly<Partial<Record<K, View>>>>>

// Optional UI bindings use the same controller. The application may wrap
// send for notices, or mirror the actual rendered view in common UI.
export type ScreenSend = (offer: Offer, input?: Fields | FormData) => Promise<Receipt | void>
export type Screen<T = View> = (args: {
  readonly main: HTMLElement
  readonly controller: Controller<T>
  readonly send?: ScreenSend
  readonly present?: (rendered: T) => void
}) => () => void
