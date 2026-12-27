// The owner (never the renderer) drives update, reset and end. No reader
// starts, pauses or reconnects the upstream task.
import { deferred } from './operation.mjs'
import { assertWire, KkwariError } from './host.mjs'
export const viewProtocol = 'relay.view/1'

// Object.isFrozen says nothing about descendants. Only trust graphs this
// module has already checked. Never traverse functions or host objects.
const checked = new WeakSet()
function unchecked(value) {
  if (!value || typeof value !== 'object' || checked.has(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null || proto === Array.prototype
}
function data(field) {
  if (!Object.hasOwn(field, 'value')) throw new TypeError('Expected a data property')
  return field.value
}
// Handle native rejections without reading .then, even for a promise with
// its own accessor. Only legacy observers await non-native thenables.
function checkAsync(value, onRejected) {
  if (!value || (typeof value !== 'object' && typeof value !== 'function') || !('then' in value)) return false
  try {
    Promise.prototype.then.call(value, undefined, onRejected ?? (() => {}))
    return true
  } catch {
    // No native Promise slots. Inspect the descriptor, including inherited
    // properties, without executing getters or running a selector's then.
  }
  const seen = new Set()
  for (let target = value; target && !seen.has(target); target = Object.getPrototypeOf(target)) {
    seen.add(target)
    const field = Object.getOwnPropertyDescriptor(target, 'then')
    if (!field) continue
    if (typeof data(field) !== 'function') return false
    if (onRejected) Promise.resolve(value).catch(onRejected)
    return true
  }
  throw new TypeError('Expected a data property')
}
function freeze(value) {
  if (!unchecked(value)) return value
  // Iterating a growing Set visits shared records and cycles just once.
  // A failed walk must never mark a partially protected graph as reusable.
  const batch = new Set([value])
  for (const item of batch) {
    Object.freeze(item)
    // Include hidden fields. Most records have no symbols, so reuse the
    // names array in the common case (see tests/client/readonly-cost.mjs).
    const keys = Object.getOwnPropertyNames(item)
    for (const symbol of Object.getOwnPropertySymbols(item)) keys.push(symbol)
    for (const key of keys) {
      const child = data(Object.getOwnPropertyDescriptor(item, key))
      if (unchecked(child)) batch.add(child)
    }
  }
  for (const item of batch) checked.add(item)
  return value
}

// A view is replaceable state. A slow consumer needs at most one pending
// snapshot. A command result, by contrast, is delivered by send() alone.
function changes(listen, signal) {
  let pending,
    slot,
    off,
    finished = false
  const done = { done: true, value: undefined }
  // Do not hand an old row to the awaiting continuation if the subscription
  // was cancelled or the owner was revoked in this same dispatch.
  function deliver() {
    if (!slot || !pending || pending.queued) return
    pending.queued = true
    queueMicrotask(() => {
      if (!pending) return
      pending.resolve(slot)
      pending = slot = undefined
    })
  }
  function release() {
    off?.()
    signal?.removeEventListener('abort', cancel)
  }
  function cancel() {
    finished = true
    slot = undefined
    pending?.resolve(done)
    pending = undefined
    release()
    return Promise.resolve(done)
  }
  if (signal?.aborted) finished = true
  else {
    signal?.addEventListener('abort', cancel, { once: true })
    off = listen(
      (value, terminal) => {
        if (finished) return
        slot = { value, done: false }
        deliver()
        if (terminal) {
          finished = true
          release()
        }
      },
      true,
      { signal },
    )
  }
  return {
    [Symbol.asyncIterator]() {
      return this
    },
    next() {
      if (pending) return Promise.reject(new KkwariError('BUSY'))
      if (finished && !slot) return Promise.resolve(done)
      pending = deferred()
      deliver()
      return pending.promise
    },
    return: cancel,
  }
}

// An observer can detach, attach or even end a task while being called.
// Queue reentrant publications, but purge immediately on reset or end.
function subscriptionFailure() {
  console.error('kkwari subscriber failed')
}
function notify(callback, ...args) {
  try {
    const result = callback(...args)
    checkAsync(result, subscriptionFailure)
  } catch {
    subscriptionFailure()
  }
}

// Preparation may ignore the abort signal or finish out of order. Only this
// subscription can pass its result into the synchronous presentation step.
function watchLatest(register, prepare, render, signal) {
  if (typeof prepare !== 'function' || typeof render !== 'function') throw new TypeError('Expected callbacks')
  let job,
    off,
    stopped = signal?.aborted
  function stop() {
    if (stopped) return
    stopped = true
    signal?.removeEventListener('abort', stop)
    off?.()
    job?.abort()
    job = undefined
    notify(render, undefined)
  }
  async function next(value, terminal) {
    if (stopped) return
    if (terminal) return stop()
    const previous = job
    const current = new AbortController()
    job = current
    previous?.abort() // An abort listener can synchronously detach or revoke.
    if (current !== job) return
    notify(render, undefined)
    if (current !== job || value === undefined) return
    try {
      const prepared = await prepare(value, current.signal)
      if (current === job && !current.signal.aborted) notify(render, prepared)
    } catch {
      if (current === job && !current.signal.aborted) subscriptionFailure()
    }
  }
  if (!stopped) {
    signal?.addEventListener('abort', stop, { once: true })
    off = register(next, true, { signal, display: true })
    if (stopped) off()
  }
  return stop
}
function snapshots(first, onObservers) {
  let current = freeze(first),
    initial = current,
    ended,
    publishing = false
  const listeners = new Set(),
    queue = []
  // Count only live view readers. A diagnostic never holds a view and
  // cannot affect delivery, even if its callback fails or detaches a screen.
  let recount = false
  function changed() {
    if (!onObservers || recount) return
    recount = true
    queueMicrotask(() => {
      recount = false
      notify(onObservers, listeners.size)
    })
  }
  function listen(callback, immediate, { signal, display, invalidate } = {}) {
    if (typeof callback !== 'function') throw new TypeError('Expected a callback')
    const detach = () => {
      signal?.removeEventListener('abort', detach)
      if (listeners.delete(entry)) changed()
    }
    const entry = (reset) =>
      notify(callback, display && current.revision === '' ? undefined : current, !!ended, reset)
    entry.invalidate = invalidate
    entry.detach = detach
    if (!ended && !signal?.aborted) {
      listeners.add(entry)
      changed()
      signal?.addEventListener('abort', detach, { once: true })
    }
    if (immediate && !signal?.aborted) entry()
    return detach
  }
  function publish(reset = false) {
    const nested = publishing
    publishing = true
    try {
      for (;;) {
        const emitted = current
        const batch = [...listeners]
        for (const entry of batch) {
          if (current !== emitted) break
          if (listeners.has(entry)) entry(reset)
        }
        if (ended) for (const entry of listeners) entry.detach()
        // A nested reset is immediate. Deliver any reconnect frame only
        // after the empty view has reached all remaining observers.
        if (nested || !queue.length) break
        current = queue.shift()
        reset = false
      }
    } finally {
      publishing = nested
    }
  }
  function update(next) {
    if (ended || next === (queue.at(-1) ?? current)) return
    // An external owner's reflection hooks can invalidate the composition.
    const before = current
    freeze(next)
    if (current !== before) return
    if (publishing) queue.push(next)
    else {
      current = next
      publish()
    }
  }
  // Replace both synchronous reads and discard queued transitions now.
  // The owner can invalidate every other task before the first callback.
  function stage(empty, terminal) {
    if (ended) return
    const before = current
    freeze(empty)
    if (current !== before) return
    queue.length = 0
    ended = terminal
    initial = current = empty
    // Only internal composition links participate. No selectors, user
    // callbacks or reads of the other owners are allowed in this phase.
    for (const entry of listeners) entry.invalidate?.(empty)
    return () => publish(true)
  }
  function clear(empty, terminal, release) {
    const announce = stage(empty, terminal)
    if (!announce) return
    release?.()
    announce()
  }
  // A selection has no transport or retained copy of previous values.
  // Cache by immutable source object, so a framework can safely read twice.
  function select(pick, { lifetime } = {}) {
    if (typeof pick !== 'function') throw new TypeError('Expected a selector')
    const cache = new WeakMap()
    function value(frame, server = false) {
      if (lifetime?.aborted) return
      if (!cache.has(frame)) {
        try {
          const picked = freeze(pick(frame))
          if (checkAsync(picked)) {
            cache.set(frame, undefined)
            console.error('kkwari select requires a synchronous value. Use watchLatest for async preparation.')
          } else cache.set(frame, picked)
        } catch {
          // Revocation or disconnect can remove a row entirely. Never let a
          // throwing projection preserve a stale value in another observer.
          cache.set(frame, undefined)
          console.error('kkwari selector failed')
        }
      }
      // A selector can reenter the owner before this read returns.
      return !lifetime?.aborted && frame === (server ? initial : current) ? cache.get(frame) : undefined
    }
    function selected(callback, immediate, options) {
      let last, off, detached,
        first = true
      // A screen can expire while the task and its offers are still current.
      // Stop listening before notifying. A cleanup callback may reenter.
      function stop() {
        detached = true
        last = undefined
        lifetime?.removeEventListener('abort', expire)
        options?.signal?.removeEventListener('abort', stop)
        off?.()
      }
      function expire() {
        if (detached) return
        stop()
        if (!options?.signal?.aborted) notify(callback, undefined, true)
      }
      if (options?.signal?.aborted) return stop
      if (lifetime?.aborted) {
        if (immediate) expire()
        return stop
      }
      if (lifetime) {
        lifetime.addEventListener('abort', expire, { once: true })
        options?.signal?.addEventListener('abort', stop, { once: true })
      }
      off = listen(
        (frame, terminal, reset) => {
          const next = frame === undefined ? undefined : value(frame)
          if (detached || lifetime?.aborted || options?.signal?.aborted || (frame !== undefined && frame !== current)) return
          const changed = first ? immediate : terminal || (reset && options?.display) || !Object.is(last, next)
          last = next
          first = false
          if (terminal && lifetime) stop()
          if (changed) return callback(next, terminal)
        },
        true,
        options,
      )
      if (detached) off()
      return stop
    }
    return Object.freeze(readable(value, selected))
  }
  function readable(value, register) {
    return {
      getSnapshot: () => value(current),
      getServerSnapshot: () => value(initial, true),
      subscribe: (notify) => register(() => notify(), false),
      watch: (callback, { signal } = {}) => register((v) => callback(v), true, { signal }),
      watchLatest: (prepare, render, { signal } = {}) => watchLatest(register, prepare, render, signal),
      changes: ({ signal } = {}) => changes(register, signal),
    }
  }
  const reader = { ...readable((v) => v, listen), select }
  const attach = (callback, invalidate) => listen(callback, false, { invalidate })
  return { reader, update, clear, stage, attach, ended: () => ended, observers: () => listeners.size }
}

// Optional transport health is a Reader. It must never mint an offer or
// change a receipt. Invalidate it before any app cleanup observer can run.
export function connectionState(first) {
  const owner = snapshots({ value: first })
  return {
    reader: owner.reader.select((frame) => frame.value),
    update: (value) => owner.update({ value }),
    retire: () => owner.stage({}, true),
  }
}

// A local publisher observes the engine directly and emits the exact object it
// returns. Every client replica waits for that publisher's separate receipt.
export function channel(first, invoke) {
  // This tag belongs to the issuing owner and never enters a UI snapshot.
  // Only a completed explicit dispatch is eligible for a numbered receipt.
  // An inner read that feeds a different owner cannot tag its output.
  const completed = new WeakSet()
  const owner = createChannel(first, invoke, { completed })
  return {
    ...owner,
    // Passing update directly to another owner's observe must not forward
    // the second argument as this owner's completion.
    update: (view) => owner.update(view),
    commit: (view) => owner.update(view, true),
    observe: (publish) => owner.controller.watch((view) => publish(view, completed.has(view))),
  }
}
export function remoteChannel(first, invoke, onObservers) {
  return createChannel(first, invoke, { hold: true, onObservers })
}
// send may be wrapped for feedback. The stable snapshot accessor still
// identifies the issuing task without putting a capability in a busy view.
const tasks = new WeakMap()
export function taskLifetime(controller) {
  return tasks.get(controller.getSnapshot)?.life.signal
}
export function taskEndReason(controller) {
  return tasks.get(controller?.getSnapshot)?.reason
}
const endsApp = (code) => code === 'FORBIDDEN' || code === 'EXPIRED' || code === 'CLOSED'

// An opening stream can lose its grant before it has a controller to
// return. The app's signal identifies that same owner during startup.
const groups = new WeakMap()
export function openingGroup(signal) {
  return groups.get(signal)
}

// Only openApp takes ownership. A plain compose can observe any number of
// tasks without acquiring the right to end them or their other owners.
export function taskGroup(signal, shutdown) {
  const owned = new Set()
  let closed = false
  const group = {
    reject(code) {
      if (endsApp(code)) shutdown(code)
    },
    claim(controller) {
      const task = tasks.get(controller?.getSnapshot)
      if (!task) return
      if (task.endApp && task.endApp !== shutdown) throw new KkwariError('DUPLICATE_OWNER')
      if (closed) return
      if (endsApp(task.reason)) return task.reason
      owned.add(task)
      task.endApp = shutdown
    },
    retire(cause) {
      closed = true
      groups.delete(signal)
      const notices = []
      for (const task of owned) {
        task.endApp = undefined
        const announce = task.retire(cause)
        if (announce) notices.push(announce)
      }
      owned.clear()
      return () => { for (const announce of notices) announce() }
    },
  }
  groups.set(signal, group)
  return group
}
// Both operands have passed assertWire. Record field order is immaterial,
// while array order (including repeated form entries) and types must match.
function sameInput(a, b) {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b))
    return false
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((k) => Object.hasOwn(b, k) && sameInput(a[k], b[k]))
  )
}
function createChannel(first, invoke, { hold = false, onObservers, completed }) {
  const { reader, update: emit, stage, attach, ended, observers } = snapshots(first, onObservers)
  const task = { life: new AbortController(), attach, retire: (cause) => discard('CLOSED', 'CLOSED', cause) }
  tasks.set(reader.getSnapshot, task)
  // A reconnect needs a fresh frame and capabilities, even if the version
  // string or data is unchanged. Keep no strong references to old views.
  const issued = new WeakMap()
  let generation = 0
  function accept(view, session = generation) {
    function belongs(object) {
      const known = issued.get(object)
      if (known !== undefined) return known === session
      issued.set(object, session)
      return true
    }
    return belongs(view) && (view.actions ?? []).every(belongs)
  }
  // A generated busy view and a remote receipt have no issuing generation.
  // Neither they nor their historical descriptors may later become offers.
  function displayOnly(view) {
    issued.set(view, null)
    for (const action of view.actions) issued.set(action, null)
    return view
  }
  accept(first)
  let active = false,
    committed = false,
    waiting,
    currentReceipt,
    latest = first
  // A remote command may settle later than its own and subsequent views.
  // Keep rendering those rows immediately. Only the available controls
  // depend on whether this task can accept another invocation yet.
  function present() {
    if (ended()) return
    emit(hold && active && latest.revision && !latest.busy
      ? displayOnly({ ...latest, busy: true, actions: [] })
      : latest)
  }
  function update(value, terminal = false) {
    if (ended() || (!terminal && latest === value)) return
    const previous = latest
    const session = generation
    const next = freeze(value)
    if (terminal && completed) {
      if (!next?.revision || next.busy !== false || completed.has(next))
        throw new KkwariError('INVALID_RESPONSE')
      completed.add(next)
    }
    // If reflection triggered a reset, these objects still belong to the
    // interrupted session. Replaying even just its actions must fail.
    if (!accept(next, session) || latest !== previous || latest === next) return
    committed = !hold && active && terminal
    currentReceipt = undefined
    latest = next
    present()
  }
  function blank(code) {
    return {
      protocol: viewProtocol,
      revision: '',
      lang: reader.getSnapshot().lang,
      columns: [],
      rows: [],
      actions: [],
      busy: false,
      code,
    }
  }
  const controller = Object.freeze({
    ...reader,
    // Only the issuing task knows whether the receipt still describes the
    // visible frame. A later observation can reuse the same controls/revision.
    isCurrent: (receipt) =>
      !!receipt && currentReceipt === receipt && !active && reader.getSnapshot() === latest,
    async send(offer, input = {}, lifetime) {
      if (ended()) throw new KkwariError(ended())
      const { signal } = task.life
      const shown = reader.getSnapshot()
      const pending = active && !committed
      const allowed = pending
        ? offer && task.intent?.offer === offer
        : shown === latest && shown.actions.includes(offer)
      if (!allowed) throw new KkwariError('STALE_VIEW')
      const form = typeof FormData !== 'undefined' && input instanceof FormData
      const data = form ? [...input.entries()] : input
      assertWire(data)
      if (ended()) throw new KkwariError(ended())
      if (signal.aborted || lifetime?.aborted) throw new KkwariError('STALE_VIEW')
      // Form iteration can synchronously publish a new offer or submit a
      // command. Recheck both the lock and the view before taking ownership.
      if (active && !committed) {
        if (task.intent?.offer !== offer) throw new KkwariError('STALE_VIEW')
        const same = task.intent.form === form && sameInput(task.intent.input, data)
        throw new KkwariError(same ? 'BUSY' : 'STALE_VIEW')
      }
      if (shown !== latest || reader.getSnapshot() !== shown) throw new KkwariError('STALE_VIEW')
      const payload = structuredClone(data)
      // A local commit must be visible before its invalidations are
      // acknowledged. One observer may submit its newly issued offer from
      // that callback. Wait only for the committing invocation to unwind.
      // Never queue a double-click on the previous frame or replay input.
      if (active) {
        if (waiting) throw new KkwariError('BUSY')
        waiting = deferred()
        const valid = await waiting.promise
        if (ended()) throw new KkwariError(ended())
        if (!valid || active || reader.getSnapshot() !== shown || latest !== shown)
          throw new KkwariError('STALE_VIEW')
      }
      // Admission is the boundary. A view can be removed during FormData
      // iteration or while waiting for a local commit. Once admitted, the
      // task still owns the result even if all its screens disappear.
      if (lifetime?.aborted) throw new KkwariError('STALE_VIEW')
      active = true
      committed = false
      task.intent = { offer, input: payload, form }
      let receipt
      try {
        if (hold) {
          present()
          // A watcher can close or replace the task synchronously.
          if (ended()) throw new KkwariError(ended())
          if (signal.aborted || latest !== shown) throw new KkwariError('STALE_VIEW')
        }
        const result = await invoke({
          revision: shown.revision,
          action: offer.action,
          input: payload,
          form,
        })
        if (ended()) throw new KkwariError(ended())
        if (signal.aborted) throw new KkwariError(offer.access === 'write' ? 'RESULT_UNKNOWN' : 'DISCONNECTED')
        // An independent receipt may not have passed through update().
        try {
          freeze(result)
        } catch {
          throw new KkwariError('INVALID_RESPONSE')
        }
        // A missing command result cannot be reconstructed by consulting a
        // store that may already contain a newer unrelated observation.
        if (
          latest === shown ||
          result?.protocol !== viewProtocol ||
          !result.revision ||
          result.busy !== false
        )
          throw new KkwariError('INVALID_RESPONSE')
        // Even when the result is still current, its descriptors describe
        // history. Only the active snapshot holds the actual offer objects.
        receipt = hold
          ? displayOnly(freeze({ ...result, actions: result.actions.map((a) => ({ ...a })) }))
          : result
        if (result === latest) currentReceipt = receipt
      } finally {
        task.intent = undefined
        active = false
        waiting?.resolve(!!receipt)
        waiting = undefined
        if (hold) present()
      }
      // Unlocking can synchronously revoke the task before send resolves.
      if (signal.aborted) throw new KkwariError(signal.reason)
      return receipt
    },
  })
  function discard(code, terminal, cause = code) {
    if (ended()) return
    task.intent = undefined
    const previous = task.life
    if (terminal) task.reason = cause
    else {
      generation++
      task.life = new AbortController()
    }
    currentReceipt = undefined
    waiting?.resolve(false)
    latest = blank(code)
    const announce = stage(latest, terminal)
    return () => {
      announce()
      previous.abort(code)
    }
  }
  function end(code = 'CLOSED') {
    const announce = discard(code, code)
    if (!announce) return
    if (endsApp(code)) task.endApp?.(code)
    announce()
  }
  return {
    controller,
    update,
    latest: () => latest,
    observers,
    reset: (code = 'RECONNECTING') => endsApp(code) ? end(code) : discard(code)?.(),
    end,
  }
}

// The slot names outlive the last frame. Keep no views or capabilities in
// this metadata, including when a new reader first binds after shutdown.
const slots = new WeakMap()
export function readerSlots(controller) {
  return slots.get(controller.getSnapshot) ?? Object.keys(controller.getSnapshot())
}

// Combine independent tasks once in the composition root. One app read is
// a vector of latest values, not an atomic commit spanning services.
export function compose(controllers, onObservers, onDenied, signal) {
  const entries = Object.entries(controllers)
  if (!entries.length || new Set(entries.map(([, c]) => c)).size !== entries.length)
    throw new KkwariError('INVALID_INPUT')
  // Subscribe before sampling each slot. A synchronous registration can
  // update another slot: earlier slots are listening, later ones have yet
  // to be sampled. The first server and client reads share this vector.
  const latest = new Map()
  const vector = () => Object.fromEntries(latest)
  let state, pendingReset
  const off = []
  function sample(key, c) {
    const before = latest.get(key)
    const view = freeze(c.getSnapshot())
    if (signal?.aborted || state?.ended()) return
    if (latest.get(key) !== before) return latest.get(key)
    if (onDenied && !view.revision && endsApp(view.code)) {
      onDenied(view.code)
      return
    }
    latest.set(key, view)
    return view
  }
  function close(code = 'CLOSED', release) {
    latest.clear()
    pendingReset = undefined
    state?.clear({}, code, release)
    // An external owner can fail to unsubscribe. Other owners must still
    // detach, and a reentrant callback must see an already closed reader.
    for (const detach of off.splice(0)) notify(detach)
  }
  try {
    for (const [key, c] of entries) {
      function invalidate(view) {
        if (state?.ended()) return
        // Write through to an in-progress sample, too. A later slot's
        // getter may revoke one we already read in this very transition.
        latest.set(key, view)
        if (state) pendingReset = state.stage(vector())
      }
      function changed() {
        if (signal?.aborted || state?.ended()) return
        const view = sample(key, c)
        if (!view || !state) return
        if (task?.reason) {
          // Several slots can be retired together. Announce the final
          // vector once, even when a borrowed task remains active.
          const announce = pendingReset
          pendingReset = undefined
          announce?.()
          return
        }
        for (const [name, other] of entries)
          if (name !== key && !sample(name, other)) return
        if (view.revision && !pendingReset) state.update(vector())
        else {
          pendingReset = undefined
          state.clear(vector())
        }
      }
      const task = tasks.get(c.getSnapshot)
      off.push(task ? task.attach(changed, invalidate) : c.subscribe(changed))
      // subscribe() may notify immediately and then change its own frame
      // again before it returns. Only the completed attachment is current.
      changed()
      // An external subscriber can close its app during registration.
      if (signal?.aborted) throw new KkwariError(signal.reason)
    }
    state = snapshots(vector(), onObservers)
  } catch (error) {
    close()
    throw error
  }
  const { reader, ended } = state
  slots.set(reader.getSnapshot, Object.freeze(entries.map(([key]) => key)))
  const controller = Object.freeze({
    ...reader,
    isCurrent(receipt) {
      for (const [, c] of entries) {
        if (ended()) return false
        if (c.isCurrent(receipt)) return !ended()
      }
      return false
    },
    async send(offer, input, lifetime) {
      if (ended()) throw new KkwariError(ended())
      const owners = entries.filter(([, c]) =>
        freeze(c.getSnapshot()).actions.includes(offer) || (offer && tasks.get(c.getSnapshot)?.intent?.offer === offer),
      )
      if (ended()) throw new KkwariError(ended())
      if (owners.length !== 1) throw new KkwariError('STALE_VIEW')
      if (lifetime?.aborted) throw new KkwariError('STALE_VIEW')
      const result = await owners[0][1].send(offer, input, lifetime)
      if (ended()) throw new KkwariError(ended())
      return result
    },
  })
  return { controller, close }
}

// CLI, tools and HTTP drivers must supply the revision they actually saw.
export function offerFor(controller, { revision, action }) {
  const view = controller.getSnapshot()
  if (view.revision !== revision) throw new KkwariError('STALE_VIEW')
  const offer = view.actions.find((item) => item.action === action)
  if (!offer) throw new KkwariError('NOT_ALLOWED')
  return offer
}
