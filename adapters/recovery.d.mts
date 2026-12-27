import type { Offer, Receipt, StreamOwner, View } from './kkwari-stream.mjs'

export type Guidance = (view: View) => {
  confirming: boolean
  retry: Offer | undefined
}
export function recoveryFor(actions: Iterable<string>): Guidance
export function confirmed(receipt: Receipt, signal?: AbortSignal): Promise<boolean>
export function trackReceipts<T extends StreamOwner>(
  owner: T,
  guidance: Guidance,
  signal?: AbortSignal,
): Readonly<T>
