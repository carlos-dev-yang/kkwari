// Framework-independent owner. The same program runs in either thread.
import { empty, reduce, refresh, view, type Event } from './rules.ts'
import { commands, type Intent } from './commands.ts'
import { reader } from './reader.ts'
import type { IO, Notify } from './transport.ts'

export function order(connect: (notify: Notify) => IO) {
  const store = reader()
  let state = empty
  let reading = false
  const io = connect(hint => apply({ hint }))
  const run = commands(io, apply)
  function apply(event: Event) {
    const next = reduce(state, event)
    if (state === next) return
    state = next
    store.publish(view(state))
    update()
  }
  async function update() {
    if (reading || !refresh(state)) return
    reading = true
    const packet = await io(state.packet ? 'read' : 'start')
    reading = false
    apply({ packet })
  }
  update()
  return {
    getSnapshot: store.getSnapshot,
    subscribe: store.subscribe,
    send: (intent: Intent) => run(state, intent),
  }
}
