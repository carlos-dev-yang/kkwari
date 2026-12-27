import type { Screen, ScreenSend, View } from '../kkwari-stream.mjs'
export function domScreen<T = View>(
  setup: (main: HTMLElement, send: ScreenSend) => (view: T) => undefined,
): Screen<T>
