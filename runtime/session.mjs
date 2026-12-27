// One serialized work queue per authorized task. The host opens and follows
// the source regardless of the number or lifetime of UI listeners. Only
// refresh actions advertised as empty-input reads can run automatically.
import { channel, offerFor } from './controller.mjs'
import { KkwariError } from './host.mjs'

const validSequence = (seq) => Number.isSafeInteger(seq) && seq >= 0 && seq <= 4294967295

export async function synchronize(owner, binding, { follow, prepare, clock = true } = {}) {
  const source = owner.controller
  const read = () => source.getSnapshot()
  const revision = () => read().rows[0]?.sequence ?? 0
  const getRead = (key) => read().actions.find((a) => a.action === key && a.access === 'read')
  let wanted = 0,
    force = false,
    closed = false,
    flight,
    loading = false,
    offline = false,
    interruptions = 0,
    readFailures = 0,
    generation = 0,
    skipped = false,
    staged,
    manual = false,
    queued = false,
    scheduled = false,
    timer,
    unsubscribe,
    detach,
    retry
  function hint(seq, immediate = false) {
    if (closed) return
    if (!validSequence(seq) || typeof immediate !== 'boolean') throw new KkwariError('INVALID_RESPONSE')
    wanted = Math.max(wanted, seq)
    force ||= immediate && !!getRead(binding.refresh)
    // A paused task may have no automatic refresh. Hide any writes as
    // soon as a newer revision is known, even if the next read is manual.
    if (
      prepare &&
      !flight &&
      !offline &&
      behind() &&
      !pending() &&
      controller.getSnapshot().actions.some((a) => a.access === 'write')
    )
      emit()
    schedule()
  }
  function behind() {
    return force || wanted > revision()
  }
  function pending() {
    return !closed && !offline && behind() && !!getRead(binding.refresh)
  }
  function invalidate() {
    generation++
    skipped = false
    staged = undefined
    readFailures = 0
    clearTimeout(retry)
    retry = null
  }
  // Give a superseding hint one chance to coalesce. If another hint
  // overtakes that read as well, let the workflow validate the snapshot.
  // The write fence depends on its accepted sequence, never this budget.
  function discard(plan) {
    if (plan.generation !== generation) return true
    if (plan.target === wanted || skipped) return false
    skipped = true
    return true
  }
  // A task using prepared HTTP reads can still act locally. On recovery
  // the notification source has already checked the new watermarks.
  // Other streams need a complete packet even at the same watermark.
  function online(value) {
    if (closed || value === !offline) return
    offline = !value
    if (offline) {
      interruptions++
      if (prepare) invalidate()
      emit()
    } else {
      if (!prepare) force = true
      // Restore local controls immediately, even if an obsolete read
      // from the disconnected transport is still draining.
      if (!flight && (prepare || !pending())) emit()
      schedule()
    }
  }
  // A slow *observation* may be prepared before entering the serial queue.
  // The live state stays available to local commands. No command or
  // write is ever replayed.
  function schedule() {
    if (queued || flight || loading || retry || scheduled || !pending()) return
    scheduled = true
    queueMicrotask(() => {
      scheduled = false
      if (queued || flight || !pending() || retry) return
      if (prepare && (!staged || discard(staged))) {
        staged = undefined
        load().catch(() => close('INVALID_RESPONSE'))
        return
      }
      const plan = staged
      staged = undefined
      run(undefined, false, plan).catch(() => close('DISCONNECTED'))
    })
  }
  function wakeAfter(ms) {
    if (closed || retry) return
    retry = setTimeout(() => {
      retry = null
      schedule()
    }, ms)
    retry.unref?.()
  }
  async function load() {
    const target = wanted
    const started = generation
    loading = true
    try {
      // An overtaken response or a retry has no display effect by itself.
      // Keep the same local offers until data, authority or controls change.
      if (controller.getSnapshot().revision !== restricted(read())) emit()
      if (closed || generation !== started) return
      const apply = await prepare(binding.refresh)
      if (closed || generation !== started) return
      // Null denotes a lost speculative read. The newer watermark is
      // still pending, so only local controls remain usable until retry.
      if (apply === null) {
        skipped = false
        wakeAfter(Math.min(5000, 250 * 2 ** Math.min(5, readFailures++)))
        return
      }
      if (typeof apply !== 'function') throw new KkwariError('INVALID_RESPONSE')
      readFailures = 0
      staged = { target, apply, generation }
    } finally {
      loading = false
      if (generation !== started) schedule()
    }
    schedule()
  }
  async function catchUp(plan) {
    for (let n = 0; n < 4 && pending(); n++) {
      const consume = () => {
        // A hint or a disconnect can also land between selecting the
        // observation and applying it to the live workflow.
        if (plan) {
          if (!pending() || discard(plan)) {
            plan.discarded = true
            return
          }
          skipped = false
        }
        force = false
        return source.send(getRead(binding.refresh), {})
      }
      const result = await (plan ? plan.apply(consume) : consume())
      if (plan || result.code) break
    }
  }
  // Controls may survive observations in two narrowly defined cases:
  // a fixed group of read-only controls or an unchanged control version
  // from the bound workflow. Every explicit operation consumes its offer.
  function sameControls(prev, next) {
    return (
      (binding.streamControls ||
        (binding.stableBy &&
          prev.rows[0]?.[binding.stableBy] !== undefined &&
          prev.rows[0][binding.stableBy] === next.rows[0]?.[binding.stableBy])) &&
      !prev.busy &&
      !next.busy &&
      !prev.code &&
      !next.code &&
      prev.actions.length === next.actions.length &&
      next.actions.length > 0 &&
      next.actions.every(
        ({ action, access }, i) =>
          (!binding.streamControls || (binding.streamControls.includes(action) && access !== 'write')) &&
          prev.actions[i].action === action &&
          prev.actions[i].access === access,
      )
    )
  }
  const { controller, update, commit, observe, end } = channel(read(), async (msg) => {
    if (msg.form) throw new KkwariError('INVALID_INPUT')
    queued = true
    try {
      if (flight) await flight
      if (closed) throw new KkwariError('CLOSED')
      if (offline && !prepare) throw new KkwariError('DISCONNECTED')
      const accepted = offerFor(controller, msg)
      const latest = read()
      const limited = prepare && (offline || behind())
      if (limited && !permittedDuringRefresh(accepted, latest)) throw new KkwariError('STALE_VIEW')
      const restrictedOffer = limited && msg.revision === restricted(latest)
      if (
        msg.revision !== issued(latest) &&
        !restrictedOffer &&
        !sameControls(controller.getSnapshot(), latest)
      )
        throw new KkwariError('STALE_VIEW')
      const offer = offerFor(source, { revision: latest.revision, action: accepted.action })
      if (prepare && accepted.access !== 'local') invalidate()
      return await run(() => source.send(offer, msg.input))
    } finally {
      queued = false
      schedule()
    }
  })
  // A revision identifies both data and its available controls. A restricted
  // frame cannot reuse unrestricted capabilities, even for one microtask.
  const issued = (raw) => (prepare && interruptions ? raw.revision + '.r' + interruptions : raw.revision)
  // Offline and catching up can permit different manual reads on the
  // same rows. A replica must never see two offer sets at one revision.
  const restricted = (raw) => issued(raw) + (offline ? '.offline' : '.pending')
  const permittedDuringRefresh = (a, raw) =>
    a.access === 'local' || (a.access === 'read' && (!!raw.code || (!offline && !getRead(binding.refresh))))
  function visible(raw) {
    if (!raw.revision) return raw
    if (offline && !prepare) {
      return {
        ...raw,
        revision: raw.revision + '.offline' + interruptions,
        actions: [],
        rows: [],
        columns: [],
        code: 'RECONNECTING',
      }
    }
    const limited = prepare && !raw.busy && (offline || behind())
    const revision = limited ? restricted(raw) : issued(raw)
    if (revision === raw.revision) return raw
    // A direct controller checks object identity. Like the Worker replica,
    // issue fresh objects whenever changing the authority over the same rows.
    const offers = limited ? raw.actions.filter((a) => permittedDuringRefresh(a, raw)) : raw.actions
    return { ...raw, revision, actions: offers.map((a) => ({ ...a })) }
  }
  function emit(automatic = false, submitted) {
    const raw = read()
    const view = visible(raw)
    if (!view.revision) {
      end(view.code)
      return
    }
    if (submitted) {
      if (submitted !== raw) throw new KkwariError('INVALID_RESPONSE')
      commit(view)
      return view
    }
    const previous = controller.getSnapshot()
    if (automatic && sameControls(previous, view)) {
      update({ ...view, revision: previous.revision, actions: previous.actions })
    } else update(view)
  }
  function run(work, opening = false, plan) {
    const before = read().rows[0]?.sequence
    const perform = async () => {
      manual = !!work
      let submitted
      try {
        submitted = await work?.()
        manual = false
        // A local transition may remove the automatic read. Its old
        // response must not become usable if the task resumes later.
        if (prepare && work && !getRead(binding.refresh)) {
          force = false
          invalidate()
        }
        // Merge notifications only for observations. For an explicit command
        // publish its own terminal frame first. schedule() will then deliver
        // newer data, even if the subsequent read must be retried.
        if (!work || (opening && !read().code)) await catchUp(plan)
        // A custom workflow must also preserve its accepted watermark.
        // Check the result before exposing any of its rows or controls.
        if (plan && !plan.discarded && validSequence(before) && !read().code) {
          const after = read().rows[0]?.sequence
          if (!validSequence(after) || after < before) await close('INVALID_RESPONSE')
        }
      } finally {
        manual = false
        if (!closed) {
          const committed = emit(!work, opening ? undefined : submitted)
          if (committed) submitted = committed
          const current = !plan || (!plan.discarded && plan.generation === generation)
          if (current && pending() && (read().code || (!work && (before ?? 0) === revision()))) {
            wakeAfter(1000)
          }
        }
      }
      return submitted
    }
    flight = Promise.resolve()
      .then(perform)
      .finally(() => {
        flight = null
        schedule()
      })
    return flight
  }
  async function close(code = 'CLOSED') {
    if (closed) return
    closed = true
    staged = undefined
    clearInterval(timer)
    clearTimeout(retry)
    unsubscribe?.()
    detach?.()
    end(code)
    await owner.close()
  }
  try {
    detach = source.subscribe(() => {
      if (!read().revision) {
        close(read().code).catch(() => {})
        return
      }
      if (manual && read().busy) emit()
    })
    // Bind before reading. Hold the first frame until any changes crossing the
    // initial GET have been reconciled. Newer hints arriving mid-read coalesce.
    unsubscribe = follow?.(
      hint,
      (code) => {
        close(code).catch(() => {})
      },
      online,
    )
    if (closed) throw new KkwariError('DISCONNECTED')
    const first = getRead(binding.open)
    if (!first) throw new KkwariError('NOT_ALLOWED')
    await run(() => source.send(first, binding.input ?? {}), true)
    if (closed) throw new KkwariError('DISCONNECTED')
    if (clock && binding.interval) {
      timer = setInterval(() => hint(0, true), binding.interval)
      timer.unref?.()
    }
    return { controller, observe, close: () => close(), hint }
  } catch (e) {
    await close()
    throw e
  }
}
