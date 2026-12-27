// Compile the public files an independent renderer receives. Expected errors
// deliberately make the check fail if the API ever starts accepting misuse.
import {
  KkwariError,
  openApp,
  openStream,
  openWorkerStream,
  openRealtime,
  type View,
  type Offer,
  type Reader,
} from '../../dist/kkwari-stream.mjs'
import { RelayError, type Offer as PreviousOffer, type Reader as PreviousReader } from '../../dist/relay-stream.mjs'

const task = await openStream({ base: '/vote', transport: 'ws' })
const c = task.controller
// Copying the full declarations twice would create two private Offer brands.
const fromPrevious: PreviousReader<View> = c
const typedFailure: KkwariError = new RelayError('CLOSED')
const className: 'KkwariError' = typedFailure.name
const render = (_: View) => {}
const off = c.watch(render)
c.subscribe(() => render(c.getSnapshot()))
const first = c.getSnapshot()
const action = first.actions.find((a) => a.access === 'write')
if (action) {
  const handedOver: PreviousOffer = action
  const result = await c.send(handedOver, { sku: 'blue' })
  const shown: boolean = c.isCurrent(result)
  if (result.code && shown) console.error(result.code)
  // @ts-expect-error A command receipt cannot be used to render current controls.
  render(result)
}
// @ts-expect-error Offers are issued, not constructed from a string.
const forged: Offer = { action: 'gallery.cast', access: 'write' }
// @ts-expect-error Only the host may supply a role.
await openStream({ base: '/vote', actor: 'curator' })
// @ts-expect-error A view is immutable.
first.rows.push({ votes: 1 })
// @ts-expect-error A selector is read only.
c.select((v) => v.rows).send(action)
const selected: Reader<string | undefined> = c.select((v) => v.code)
for await (const _value of selected.changes()) break
const amounts = c.select((v) => Object.freeze({
  items: [{ total: 31000, run: () => c.send(v.actions[0]!) }],
}))
amounts.watch((view) => {
  if (!view) return
  void view.items[0]!.run()
  // @ts-expect-error A frozen wrapper also protects nested records.
  view.items[0]!.total = 100
  // @ts-expect-error The projected array is not an editable draft.
  view.items.pop()
})
// TypeScript's () => void alone accepts async callbacks. Presentation
// must enter through the separate, synchronous commit boundary.
// @ts-expect-error a synchronous selection cannot yield a promise
c.select(async (v) => v.busy)
// @ts-expect-error a single thenable branch is enough to invalidate the selector
c.select((v) => (v.code ? { then: () => 1 } : v.busy))
// @ts-expect-error watch is for immediate rendering
selected.watch(async (code) => console.log(code))
const stopLatest = selected.watchLatest(
  async (code, signal) => signal.aborted ? '' : code.toUpperCase(),
  (text) => { const shown: string | undefined = text },
)
stopLatest()
// @ts-expect-error only the preparation may suspend
selected.watchLatest((value) => value, async (text) => console.log(text))
// @ts-expect-error the display must handle a cleared value
selected.watchLatest((value) => value, (text: string) => console.log(text))
off()
await task.close()
const group = await openApp({
  first: (signal) => openWorkerStream({ signal, entry: '/assets/gallery-worker.js', base: '/vote' }),
  second: (signal) => openStream({ signal, base: '/shop', transport: 'sse' }),
})
group.controller.watch((snapshot) => {
  if (snapshot.second) render(snapshot.second)
  // @ts-expect-error Unknown task name.
  render(snapshot.third)
})
await group.close()
await openRealtime({
  connect: ({ signal, packet }) => {
    const channel = new MessageChannel()
    signal.addEventListener('abort', () => channel.port1.close())
    channel.port1.onmessage = (e) => packet(e.data)
    return (data) => channel.port1.postMessage(data)
  },
})

import { reactScreen } from '../../dist/screen/react.mjs'
import { vueScreen } from '../../dist/screen/vue.mjs'
import { domScreen } from '../../dist/screen/dom.mjs'
import { useKkwari as reactReader, useRelay as oldReactReader } from '../../dist/react.mjs'
import { useKkwari as vueReader, useRelay as oldVueReader } from '../../dist/vue.mjs'
const reactFrame: View = reactReader(c)
const vueFrame: View = vueReader(c).value
const oldReactFrame: View = oldReactReader(fromPrevious)
const oldVueFrame: View = oldVueReader(fromPrevious).value
const main = document.createElement('main')
const screen = reactScreen(({ view, send }) => {
  const offered = view.actions[0]
  if (offered) void send(offered)
  // @ts-expect-error a command name alone cannot authorize a write
  void send('gallery.cast')
  return String(view.rows[0]?.total ?? '')
})
screen({ main, controller: c, present: (s) => render(s) })()
const rows = vueScreen((send) => (view) => {
  if (view.actions[0]) void send(view.actions[0])
  return view.busy ? 'busy' : 'ready'
})
rows({ main, controller: c })()
domScreen((root, send) => (state) => {
  root.textContent = state.revision
  const offer = state.actions[0]
  if (offer) root.onclick = () => void send(offer)
})({ main, controller: c })()
// @ts-expect-error a read-only slice does not have dispatch authority
screen({ main, controller: c.select((s) => s) })
// @ts-expect-error a full frame cannot be replaced by a submission receipt
const mixed: View = await c.send(first.actions[0]!)
