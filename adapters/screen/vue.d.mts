import type { Screen, ScreenSend, View } from '../kkwari-stream.mjs'
export function vueScreen<T = View>(setup: (send: ScreenSend) => (view: T) => unknown): Screen<T>
