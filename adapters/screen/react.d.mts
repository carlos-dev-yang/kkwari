import type { Screen, ScreenSend, View } from '../kkwari-stream.mjs'
export function reactScreen<T = View>(
  component: (props: { readonly view: T; readonly send: ScreenSend }) => unknown,
): Screen<T>
