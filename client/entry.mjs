// This entry is static and identical for all accounts. The Worker asks Go
// which resources the current origin may use. No renderer handles HTTP.
import { monitor } from './monitor.mjs'
import { launch } from './browser.mjs'
import { disposePage, onLeave } from '../adapters/page.mjs'
import { pageFor } from './registration.mjs'
const root = document.getElementById('app')
const screen = root.dataset.screen
const flags = document.body.dataset
const record = monitor(screen)
const issues = new Set(),
  status = document.getElementById('network')
const failures = {
  INVALID_PAGE: '등록된 화면 모듈을 불러오지 못했습니다',
  VERSION_MISMATCH: '화면과 엔진의 버전이 다릅니다',
  UNSUPPORTED_DOCUMENT: '이 브라우저에는 화면을 여는 데 필요한 기능이 없습니다',
  UNSUPPORTED_WORKER: '이 브라우저의 Worker에는 업무 실행에 필요한 기능이 없습니다',
  WORKER_FAILED: '브라우저에서 Worker를 시작하거나 연결하지 못했습니다',
  WASM_UNAVAILABLE: '브라우저에서 업무 모듈을 열지 못했습니다',
  DISCONNECTED: '서버에 연결하지 못했습니다',
  TIMEOUT: '연결 대기 시간이 지났습니다',
  FORBIDDEN: '접근 권한이 바뀌었습니다',
}
// A screen import can fail even after a successful Worker handshake.
// Reopening must obtain the identity again, never reuse a cached grant.
function terminal(code) {
  if (flags.runtime !== 'worker') return
  const revoked = code === 'FORBIDDEN'
  flags.runtime = revoked ? 'revoked' : 'closed'
  disposePage()
  delete flags.engine
  delete flags.modules
  delete flags.gallery
  delete root.dataset.accounts
  delete root.dataset.actor
  const main = document.createElement('main'),
    title = document.createElement('h1'),
    button = document.createElement('button')
  main.className = 'rt-closed'
  title.id = 'start-error'
  title.textContent = failures[code] ?? '화면을 열 수 없습니다'
  main.append(title)
  button.setAttribute('aria-describedby', title.id)
  if (code === 'UNSUPPORTED_DOCUMENT' || code === 'UNSUPPORTED_WORKER') {
    const advice = document.createElement('p')
    advice.textContent = '브라우저를 업데이트하거나 다른 브라우저에서 열어 주세요.'
    main.append(advice)
  }
  button.textContent = '다시 연결'
  button.onclick = () => location.reload()
  main.append(button)
  document.body.replaceChildren(main)
  button.focus()
}
const loaded = []
function observe(e) {
  if (e.type === 'terminal') return terminal(e.code)
  if (e.tab) flags.engine = e.tab
  record(e)
  if (e.type === 'instance') {
    loaded.push(e.id)
    flags.modules = loaded.join(',')
  }
  if (e.type === 'network') {
    if (e.status === 'retry') issues.add(e.topic)
    else if (e.status === 'live') issues.delete(e.topic)
    status.hidden = issues.size === 0
    status.textContent = issues.size ? '실시간 연결 복구 중 · 마지막으로 확인한 값입니다.' : ''
  }
  if (e.type === 'compile' || e.type === 'instance')
    performance.mark?.('kkwari.' + e.type + '.' + e.id, { detail: e })
}
async function start() {
  flags.runtime = 'worker'
  const page = pageFor(screen)
  if (!page) return terminal('INVALID_INPUT')
  const { actor, accounts, links } = await launch(screen, observe)
  const label = links.find((l) => l.name === actor).label
  Object.assign(root.dataset, { actor, accounts: JSON.stringify(accounts) })
  flags.gallery = JSON.stringify({ actor, label, links, screen })
  const deadline = setTimeout(() => terminal('TIMEOUT'), 15000)
  onLeave(() => clearTimeout(deadline))
  try {
    const pending = page.load()
    // A loader that forgot to return import() leaves the splash visible
    // forever and cancels the startup timeout without mounting a page.
    if (typeof pending?.then !== 'function') return terminal('INVALID_PAGE')
    await pending
  } finally {
    clearTimeout(deadline)
  }
}
start().catch((e) => {
  if (e?.code !== 'CLOSED') terminal(e?.code)
})
