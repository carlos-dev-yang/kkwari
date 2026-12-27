import type { AppOwner, AppView, Slot, launch } from './browser.mjs'
import type { Transport } from '../adapters/kkwari-stream.mjs'
export type { Controller, Reader, Offer, Receipt, View } from '../adapters/kkwari-stream.mjs'
export type { Row, AppView, AppController, TaskView, Slot } from './browser.mjs'
export { guidance } from './browser.mjs'
export { KkwariError, RelayError } from '../adapters/kkwari-stream.mjs'
export { readers, type Shown } from './readers.mjs'
export { confirmed } from '../adapters/recovery.mjs'

type Route = Slot | 'room'
type Options = {
  readonly transport?: Transport
  readonly observe?: Parameters<typeof launch>[1]
}
type StartOptions = Options & {
  readonly actor?: never
  readonly engine?: never
  readonly grants?: never
}
/** Call once per document, outside all UI lifetimes. */
export function startKkwari<K extends Route, T extends StartOptions = Options>(
  screen: K, options?: T & { [P in keyof T]: P extends keyof Options ? Options[P] : never },
): Promise<K extends 'room' ? AppOwner<keyof AppView> : AppOwner<K>>
export { startKkwari as startRelay }
