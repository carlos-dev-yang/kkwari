// The page owns the application. Observers, routes within a task and
// reconnecting transports never own it. A terminal denial has the same
// teardown semantics as leaving the document, including transient inputs.
// The document can fail its capability check before it owns any resources.
let life,
  disposed = false
function pageSignal() {
  if (!life) {
    life = new AbortController()
    if (disposed) life.abort()
  }
  return life.signal
}
export function disposePage() {
  if (disposed) return
  disposed = true
  life?.abort()
}
export function onLeave(cleanup) {
  if (disposed) cleanup()
  else pageSignal().addEventListener('abort', cleanup, { once: true })
}
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', disposePage, { once: true })
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) location.reload()
  })
}

// A setting of the application owner, separate from controller.send.
// A failed change leaves the selected mode and the last view untouched.
export function bindTransport(select, owner, report, changed = () => {}) {
  let active = select.value
  const signal = pageSignal()
  document.body.dataset.transport = active
  select.disabled = false
  select.onchange = async () => {
    const next = select.value
    select.disabled = true
    select.setAttribute('aria-busy', 'true')
    report('')
    try {
      await owner.switchTransport(next)
      if (signal.aborted) return
      active = next
      document.body.dataset.transport = next
      const url = new URL(location.href)
      url.searchParams.set('transport', next)
      history.replaceState(history.state, '', url)
      changed(next)
    } catch (error) {
      if (!signal.aborted)
        report(
          error.code === 'BUSY'
            ? '제출한 작업을 확인한 뒤 전송 방식을 바꿔 주세요.'
            : '전송 방식을 바꾸지 못했습니다. 기존 연결을 유지합니다.',
        )
    } finally {
      select.value = active
      select.disabled = signal.aborted
      select.removeAttribute('aria-busy')
    }
  }
  onLeave(() => {
    select.onchange = null
    select.disabled = true
  })
}
