import { assertWire, KkwariError } from './host.mjs'

function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const item of Object.values(value)) freeze(item)
    Object.freeze(value)
  }
  return value
}

// The render thread owns only a read-only projection. subscribe() and the
// first read are atomic with respect to incoming messages on this event loop.
export async function connect(transport, { scope, profile, wireId, generation = crypto.randomUUID() }) {
  const hello = { type: 'open', scope, profile, generation, ...(wireId === undefined ? {} : { wireId }) }
  return channel(transport, generation, (accept) => {
    assertWire(hello)
    return transport.send(structuredClone(hello), accept)
  })
}

// Trusted composition root only. A UI never opens an engine with its own grants.
export async function bindView(
  transport,
  { module, grants, lang = 'ko', scope, profile, wireId, generation = crypto.randomUUID() },
) {
  const hello = { type: 'bind', module, grants, lang, scope, profile, wireId, generation }
  return channel(transport, generation, (accept) => {
    assertWire(hello)
    return transport.send(structuredClone(hello), accept)
  })
}

// The server has already opened a live engine and sent a projection for SSR.
// No client-provided permission or snapshot is ever assigned to the engine.
export function attach(transport, initial) {
  return channel(transport, initial.stamp.generation, (accept) => accept(initial))
}

async function channel(transport, generation, initialize) {
  const listeners = new Set()
  let current
  let closed = false
  let active = false
  let notifying = false
  function newer(view, prior = current) {
    if (closed || view.stamp.generation !== generation) return false
    if (prior && prior.stamp.revision >= view.stamp.revision) return false
    if (prior && prior.stamp.contract !== view.stamp.contract) throw new KkwariError('INCOMPATIBLE')
    return true
  }
  function accept(view) {
    if (!newer(view)) return
    current = freeze(view)
    notifying = true
    try {
      for (const notify of [...listeners]) {
        if (!listeners.has(notify)) continue
        // A faulty observer cannot interrupt a write or its acknowledgement.
        try {
          notify(current)
        } catch (error) {
          console.error('kkwari subscriber failed', error)
        }
      }
    } finally {
      notifying = false
    }
  }
  const live = () => {
    if (closed) throw new KkwariError('CLOSED')
  }
  try {
    await initialize(accept)
    if (!current) throw new KkwariError('INVALID_RESPONSE')
  } catch (e) {
    await transport.close()
    throw e
  }
  async function invoke(type, action, input, shown) {
    live()
    if (shown !== current) throw new KkwariError('STALE_VIEW')
    if (active) throw new KkwariError('BUSY')
    if (typeof action !== 'string') throw new KkwariError('INVALID_INPUT')
    assertWire(input)
    const event = { type, stamp: shown.stamp, action, input: structuredClone(input) }
    let received,
      ready,
      accepting = true
    active = true
    try {
      // An observer can act synchronously on a new offer. Finish notifying
      // its siblings before a synchronous transport can publish again.
      if (notifying) {
        await Promise.resolve()
        live()
        if (shown !== current) throw new KkwariError('STALE_VIEW')
      }
      await transport.send(event, (view) => {
        if (!accepting || !newer(view, received ?? current)) return
        if (ready) throw new KkwariError('INVALID_RESPONSE')
        received = freeze(view)
        // Rust never offers an action while an effect is pending. Publish
        // progress immediately, but the next action can only be used after
        // HTTP completion / Worker done / native transport release.
        if (view.actions?.length) ready = received
        else accept(received)
      })
      live()
      if (!received || received.busy) throw new KkwariError('INVALID_RESPONSE')
    } finally {
      accepting = false
      active = false
    }
    if (ready) accept(ready)
    return received
  }

  return {
    read() {
      live()
      return current
    },
    watch(callback, select = (x) => x) {
      live()
      let last = select(current)
      const notify = (view) => {
        const next = select(view)
        if (!Object.is(next, last)) {
          last = next
          callback(next)
        }
      }
      listeners.add(notify)
      try {
        callback(last)
      } catch (error) {
        listeners.delete(notify)
        throw error
      }
      return () => listeners.delete(notify)
    },
    // Host-only revision notice. A duplicate leaves the existing stamp valid.
    async invalidate(change) {
      live()
      if (active) throw new KkwariError('BUSY')
      await transport.send({ ...change, type: 'invalidate', stamp: current.stamp }, accept)
      live()
    },
    dispatch: (action, input = {}, shown = current) => invoke('dispatch', action, input, shown),
    dispatchForm: (action, entries, shown = current) => invoke('form', action, entries, shown),
    async close() {
      if (closed) return
      closed = true
      listeners.clear()
      current = null
      await transport.close()
    },
  }
}
