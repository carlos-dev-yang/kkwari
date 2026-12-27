// Keep the actual composition in the same type check as its consumers.
import { openApp, openTask } from './browser.mjs'
import { roomOpeners, type RoomSlot } from './contracts.mts'
import type { Options, Transport } from '../adapters/kkwari-stream.mjs'

export function openRoom(
  via: (slot: RoomSlot) => Transport,
  options: Pick<Options, 'signal' | 'onObservers'>,
) {
  const task = <K extends RoomSlot>(key: K) => (signal: AbortSignal) =>
    openTask({ base: `/${key}`, transport: via(key), signal })
  return openApp(roomOpeners(task), options)
}

export type RoomController = Awaited<ReturnType<typeof openRoom>>['controller']
