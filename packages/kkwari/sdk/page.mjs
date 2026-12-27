// Wall-clock timers can already be due on the first turn after a browser
// restores a page. Preserve the remaining time of each local Worker deadline
// so a queued heartbeat and a queued timeout cannot race on restoration.
export function pageTimers(view, close) {
  const pending = new Set()
  let suspended = false
  function arm(job) {
    job.due = performance.now() + job.remaining
    job.handle = setTimeout(() => {
      if (pending.delete(job)) job.run()
    }, job.remaining)
  }
  function cancel(job) {
    if (pending.delete(job)) clearTimeout(job.handle)
  }
  function hide(event) {
    if (event.persisted !== true) return close()
    if (suspended) return
    suspended = true
    const now = performance.now()
    for (const job of pending) {
      clearTimeout(job.handle)
      job.remaining = Math.max(0, job.due - now)
    }
  }
  function show(event) {
    if (!suspended || !event.persisted) return
    suspended = false
    for (const job of pending) arm(job)
  }
  view.addEventListener('pagehide', hide)
  view.addEventListener('pageshow', show)
  return {
    setTimeout(run, remaining) {
      const job = { run, remaining }
      pending.add(job)
      if (!suspended) arm(job)
      return job
    },
    clearTimeout: cancel,
    dispose() {
      view.removeEventListener('pagehide', hide)
      view.removeEventListener('pageshow', show)
      for (const job of pending) cancel(job)
    },
  }
}
