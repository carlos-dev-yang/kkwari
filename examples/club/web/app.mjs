import { button, clear, el, icon, mount, test } from './ui.mjs'
import { market } from './market.mjs'
import { social } from './social.mjs'
import { pulse } from './pulse.mjs'
import { gallery } from './gallery.mjs'

const main = document.querySelector('main')
const nav = document.querySelector('nav')
const account = document.querySelector('#account')
const sections = { market, pulse, gallery, social }
const links = { home: '한눈에', market: '스토어', social: '커뮤니티', pulse: '라이브', gallery: '투표', orders: '주문 내역' }

// Only the login shell talks to the three identity routes. The installed Worker
// owns session binding, permissions and every business request.
const sessionName = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value)
async function identity(path, data, sessionId) {
  const abort = new AbortController()
  const timeout = setTimeout(() => abort.abort(), 10000)
  try {
    const headers = { 'Content-Type': 'application/json' }
    if (path === '/api/logout') headers['X-Kkwari-Session'] = sessionId
    const response = await fetch(path, {
      cache: 'no-store', credentials: 'same-origin', redirect: 'error', signal: abort.signal,
      ...(data && { method: 'POST', headers, body: JSON.stringify(data) }),
    })
    if (response.ok && path === '/api/me') {
      const { actor, id } = await response.json()
      if (!sessionName(actor) || !sessionName(id)) throw new Error()
      return { actor, id }
    }
    await response.body?.cancel()
    if (!response.ok || (path === '/api/logout' && response.status !== 204))
      throw Object.assign(new Error(), { status: response.status })
  } finally {
    clearTimeout(timeout)
  }
}
function issue(text, id = 'startup-error') {
  clear(main)
  main.className = 'wrap wait'
  const alert = test(el('h2', '', text), id)
  alert.setAttribute('role', 'alert')
  main.append(alert, button('retry', 'primary', '다시 시도', () => location.reload()))
  main.focus()
}
function login() {
  clear(main)
  main.className = 'wrap welcome'
  main.append(document.querySelector('#entry').content.cloneNode(true))
  const form = main.querySelector('form')
  const code = form.elements.password
  const name = form.elements.name
  const submit = form.querySelector('[type=submit]')
  const show = form.querySelector('[type=button]')
  const error = form.querySelector('[role=alert]')
  submit.append(icon('next'))
  form.querySelector('.choose').append(icon('down'))
  function reveal(open) {
    code.type = open ? 'text' : 'password'
    show.setAttribute('aria-pressed', String(open))
    show.replaceChildren(icon(open ? 'hide' : 'eye'))
  }
  reveal(false)
  show.onclick = () => reveal(code.type === 'password')
  name.onchange = () => {
    code.value = error.textContent = ''
    reveal(false)
  }
  window.addEventListener('pagehide', () => { code.value = '' })
  form.onsubmit = async event => {
    event.preventDefault()
    if (submit.disabled) return
    error.textContent = ''
    const request = identity('/api/login', { name: name.value, password: code.value })
    code.value = ''
    reveal(false)
    name.disabled = code.disabled = show.disabled = submit.disabled = true
    try {
      await request
      location.reload()
    } catch (reason) {
      error.textContent = [400, 401, 403].includes(reason.status)
        ? '계정과 입장 코드를 다시 확인하세요.'
        : '로그인할 수 없습니다. 서버 연결을 확인하고 다시 시도하세요.'
      name.disabled = code.disabled = show.disabled = submit.disabled = false
      code.focus()
    }
  }
}

async function logout(sessionId) {
  clear(main)
  main.append(el('p', 'wait', '로그아웃 중입니다.'))
  try {
    await identity('/api/logout', {}, sessionId)
    location.reload()
  } catch (reason) {
    if (reason.status === 401) location.reload()
    else if (reason.status === 403) issue('로그인 정보가 바뀌었습니다. 다시 시도하면 현재 로그인 상태를 확인합니다.')
    else issue('로그아웃을 확인하지 못했습니다. 다시 시도하면 로그인 상태만 확인합니다.')
  }
}

function openClub(app, admission) {
  const { controller, actor, flows } = app
  if (!sessionName(actor)) {
    app.close()
    return issue('현재 계정을 확인할 수 없습니다. 클럽 빌드를 확인하세요.')
  }
  // Another tab can replace the login between /api/me and Worker startup.
  // Never sign out on mismatch or switch this document to a newer session ID.
  if (actor !== admission.actor) {
    app.close()
    return location.reload()
  }
  const complete = snapshot => Object.keys(sections).every(key => Object.hasOwn(snapshot, key))
  if (!flows || !complete(flows) || !complete(controller.getSnapshot())) {
    app.close()
    return issue('네 업무가 포함된 Print Club 빌드를 확인하세요.')
  }
  let ended = false, stopSession
  const stops = []
  // Edits belong only to this signed-in document, across its own menu changes.
  const drafts = new Map()
  function detach() {
    for (const stop of stops.splice(0)) stop()
    clear(main)
  }
  function leave(signout) {
    if (ended) return
    ended = true
    drafts.clear()
    stopSession?.()
    detach()
    for (const part of [account, nav]) {
      clear(part)
      part.hidden = true
    }
    app.close()
    if (signout) logout(admission.id)
    else issue('연결이 종료되었습니다. 다시 입장하세요.', 'session-ended')
  }
  function go(page, initial = false) {
    if (ended) return
    if (!initial) {
      main.focus({ preventScroll: true })
      window.scrollTo(0, 0)
    }
    if (main.classList.contains(page)) return
    detach()
    main.className = 'wrap content ' + page
    main.ariaLabel = links[page]
    for (const item of nav.children) {
      if (item.dataset.testid === 'nav-' + page) item.setAttribute('aria-current', 'page')
      else item.removeAttribute('aria-current')
    }
    const home = page === 'home'
    const keys = home ? Object.keys(sections) : [page === 'orders' ? 'market' : page]
    for (const key of keys) {
      const root = test(el('section', 'module ' + key + '-panel'), key)
      root.ariaLabel = links[page === 'orders' ? 'orders' : key]
      main.append(root)
      stops.push(mount(root, app, key, sections[key], { home, page, go, drafts }))
    }
  }
  for (const [key, title] of Object.entries(links)) {
    nav.append(button('nav-' + key, 'tab', title, () => go(key)))
  }
  const out = button('logout', 'text', '로그아웃', () => leave(true))
  out.prepend(icon('logout'))
  account.append(test(el('strong', '', actor), 'actor'), out)
  nav.hidden = account.hidden = false
  go('home', true)
  stopSession = controller.select(complete).watch(active => {
    if (!active) leave(false)
  })
}

async function start() {
  let admission
  try {
    admission = await identity('/api/me')
  } catch (error) {
    if (error.status === 401) return login()
    return issue('클럽 서버의 로그인 정보를 확인할 수 없습니다.')
  }
  let app
  try {
    const { startKkwari } = await import('/kkwari/index.mjs')
    app = await startKkwari({ lang: 'ko' })
    openClub(app, admission)
  } catch (error) {
    app?.close()
    if (error.code === 'FORBIDDEN' || error.code === 'EXPIRED')
      return issue('접근 권한이 바뀌었습니다. 다시 입장하세요.', 'session-ended')
    issue('클럽을 열 수 없습니다. 연결과 빌드 파일을 확인하세요.')
  }
}
start()
