import { bindTransport, onLeave } from '../../adapters/page.mjs'
import { direct, openGallery } from '#kkwari-interface'
import { screens } from './screens.mjs'

const config = JSON.parse(document.body.dataset.gallery)
const { screen, label, actor, source, links } = config
const here = new URL(location.href)
let transport = ['ws', 'sse'].includes(here.searchParams.get('transport'))
  ? here.searchParams.get('transport')
  : screen === 'vote'
    ? 'ws'
    : 'sse'
const worker = direct || (config.worker && here.searchParams.get('engine') === 'worker')
const engine = worker
  ? '브라우저 Worker · Wasm'
  : config.target === 'wasm'
    ? '서버 · Wasm'
    : '서버 · 네이티브 Rust'
const framework = { vote: 'React', host: 'Vue', wall: 'DOM' }[screen]
const app = document.getElementById('app')
const find = (q) => app.querySelector(q)
const labels = { ws: 'WebSocket', sse: 'SSE' }
const errorText = {
  RESULT_UNKNOWN: '요청 결과를 확인하지 못했습니다. 다시 보내기 전에 현재 상태를 확인해 주세요.',
  STALE_VIEW: '동작이 바뀌었습니다. 갱신된 내용을 확인해 주세요.',
  STALE_RESOURCE: '다른 화면에서 먼저 변경했습니다. 최신 내용을 확인해 주세요.',
  RECONNECTING: '연결이 끊겨 최신 상태를 다시 받고 있습니다.',
  EXPIRED: '연결 시간이 끝났습니다.',
  FORBIDDEN: '이 화면의 접근 권한이 변경되었습니다.',
  INVALID_INPUT: '입력과 작품을 확인해 주세요.',
  NOT_ALLOWED: '지금은 할 수 없는 동작입니다.',
  DISCONNECTED: '연결이 끊겼습니다.',
  TRANSPORT: '처리 결과를 확인해야 합니다.',
  INVALID_RESPONSE: '받은 값을 검증할 수 없습니다.',
  TIMEOUT: '서버 응답이 늦어지고 있습니다.',
}
export const clockText = (seconds) =>
  [Math.floor(seconds / 60), seconds % 60].map((x) => String(x).padStart(2, '0')).join(':')
export const titleFor = (p) => (p.open ? '다음 전시의 대표작은?' : '투표 결과')
export const caption = (p) =>
  p.open
    ? '마감 전까지 다른 작품으로 바꿀 수 있어요.'
    : p.leaders === 0
      ? '참여한 관객 없이 투표를 마쳤습니다.'
      : p.leaders === 1
        ? '가장 많은 표를 받은 작품입니다.'
        : '같은 수의 표로 공동 1위를 차지했습니다.'
const icon = (d) =>
  `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="${d}" /></svg>`
const chevron = icon('m5 9 7 7 7-7')
const people = icon(
  'M2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2M5 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0m11-3a3.5 3.5 0 0 1 0 7m2 3q4 1 4 5v2',
)
const pulse = icon('M1 12h5l4-10 5 20 3-10h5')
export const clockIcon =
  '<svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true"><circle cx="20" cy="20" r="18"/><path d="M20 9v11l9 5"/></svg>'
function markup() {
  app.innerHTML = `
    <a class="skip" href="#stage">본문으로</a>
    <header><div class="top">
      <a class="brand" href="/"><img width="46" height="42" src="/layers.svg" alt="">Folio</a>
      <nav aria-label="실시간 전시"></nav>
      <span class="status" role="status">연결 중</span>
      <div class="account"><button class="person" aria-expanded="false" aria-controls="guests"><span class="face" aria-hidden="true"></span><span></span>${chevron}</button>
      <div hidden id="guests"><strong>다른 관객으로 열기</strong></div></div>
    </div></header>
    <div class="alert" role="alert" hidden><span></span><button></button></div>
    <main id="stage" tabindex="-1"><p class="wait">전시실에 연결하고 있습니다.</p></main>
    <footer><div class="strip"><div class="summary">${people}<span id="voters"></span><span class="dot">•</span><span id="round"></span></div>
     <div class="tools">${screen === 'vote' ? `<label class="switch"><select id="renderer" aria-label="화면 방식"><option value="react">React 전시</option><option value="vue">Vue 목록</option><option value="dom">DOM 간편</option><option value="off">화면 분리</option></select>${chevron}</label>` : ''}
     <label><select id="transport" aria-label="전송 방식"><option value="ws">WebSocket</option><option value="sse">SSE</option></select>${chevron}</label>
     <button id="inspect">${pulse}전달 기록</button></div>
    </div></footer>
    <dialog aria-labelledby="dialog-heading">
     <div class="dialog-head"><h2 id="dialog-heading">전달 기록</h2><button id="dismiss" aria-label="닫기">${icon('M5 5l14 14M19 5 5 19')}</button></div>
     <p class="route"></p>
     <div class="sample"><div><small>구독으로 받은 집계</small><strong id="sample-value"></strong></div><button id="detach">구독 해제</button></div>
     <p id="observation">이 창의 구독을 해제해도 엔진은 계속 변경을 받습니다.</p>
     <div class="history" tabindex="0" role="region" aria-label="전달 내역"><table><caption>최근 수신과 명령 40건</caption><thead><tr><th>시각</th><th>동작</th><th>연결·순번</th><th>원본 / 참조</th></tr></thead><tbody></tbody></table></div>
     <div id="deployment"></div>
    </dialog>`
  const tab = { vote: '관객 투표', host: '진행실', wall: '전광판' }
  const linkTo = (item, active = false) => {
    const a = document.createElement('a')
    a.href = item.url
    if (active) a.setAttribute('aria-current', 'page')
    else {
      a.target = '_blank'
      a.rel = 'noopener'
    }
    return a
  }
  for (const [page, name] of Object.entries(tab)) {
    const item = links.find((x) => x.name === actor && x.page === page) ?? links.find((x) => x.page === page)
    const a = linkTo(item, screen === page)
    a.textContent = name
    find('nav').append(a)
  }
  find('.face').classList.add('face-' + actor)
  find('.person span:nth-child(2)').textContent = label
  const menu = find('#guests'),
    trigger = find('.person')
  for (const item of links.filter((x) => x.page === 'vote' && x.name !== actor)) {
    const a = linkTo(item)
    const face = document.createElement('span')
    face.className = 'face face-' + item.name
    a.append(face, item.label)
    menu.append(a)
  }
  function toggle(open) {
    menu.hidden = !open
    trigger.setAttribute('aria-expanded', String(open))
  }
  trigger.onclick = () => toggle(menu.hidden)
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.account')) toggle(false)
  })
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !menu.hidden) {
      toggle(false)
      trigger.focus()
    }
  })
  document.addEventListener('focusin', (event) => {
    if (!event.target.closest('.account')) toggle(false)
  })
  const select = find('#transport')
  select.value = transport
  if (direct) select.disabled = true
  else
    select.onchange = () => {
      here.searchParams.set('transport', select.value)
      location.assign(here)
    }
  if (!direct && config.worker) {
    const a = document.createElement('a'),
      dest = new URL(location.href)
    if (worker) dest.searchParams.delete('engine')
    else dest.searchParams.set('engine', 'worker')
    a.href = dest.href
    a.textContent = worker ? '서버 엔진으로 열기 →' : '이 탭의 Worker에서 실행 →'
    find('#deployment').append(a)
  }
}
const kinds = { view: '화면', retry: '재연결', send: '명령', result: '완료', rejected: '거절', end: '종료' }
function diagnostics() {
  const log = []
  const dialog = find('dialog'),
    tbody = find('tbody'),
    button = find('#detach')
  const clock = new Intl.DateTimeFormat('ko-KR', {
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
  function insert(entry) {
    const tr = tbody.insertRow(0)
    for (const col of entry) tr.insertCell().textContent = col
    if (tbody.rows.length > 40) tbody.deleteRow(40)
  }
  function trace(e) {
    if (e.kind === 'end' || e.kind === 'retry') {
      log.length = 0
      tbody.replaceChildren()
    }
    const event = e.kind === 'view' && e.busy ? '처리 중' : kinds[e.kind]
    const name = e.call ? event + ' #' + e.call : event
    const entry = [
      clock.format(Date.now()),
      name,
      e.generation + ' · ' + (e.seq ?? '–'),
      e.at ? '화면 ' + e.at : e.source ? '서버 ' + e.source : '–',
    ]
    log.unshift(entry)
    if (log.length > 40) log.pop()
    if (dialog.open) insert(entry)
  }
  function bind(controller) {
    let off
    const summary = find('#sample-value')
    function resume() {
      off = controller.watch((v) => {
        const p = v.rows[0]
        summary.textContent = p ? `${p.total}명 · 순번 ${p.sequence}` : '연결 대기'
      })
      button.textContent = '구독 해제'
    }
    button.onclick = () => {
      if (off) {
        off()
        off = null
        button.textContent = '다시 구독'
      } else resume()
    }
    find('#inspect').onclick = () => {
      tbody.replaceChildren()
      for (const e of [...log].reverse()) insert(e)
      resume()
      dialog.showModal()
      dialog.querySelector('.history').scrollTop = 0
    }
    find('#dismiss').onclick = () => dialog.close()
    dialog.addEventListener('close', () => {
      off?.()
      off = null
      summary.textContent = ''
    })
  }
  return { trace, bind }
}

export async function start(mount, loaders) {
  markup()
  const main = find('main')
  const life = new AbortController()
  const { trace: log, bind } = diagnostics()
  let metrics, terminal
  function trace(e) {
    if (e.kind === 'end') terminal = e.code
    log(e)
    metrics?.()
  }
  const opts = { base: '/' + screen, transport, trace, signal: life.signal }
  document.body.dataset.page = screen
  document.body.dataset.transport = transport
  document.body.dataset.runtime = worker ? 'worker' : config.target
  const displayError = (message, reload = false) => {
    const el = find('.alert')
    el.hidden = !message
    find('.alert span').textContent = message ?? ''
    find('.alert button').textContent = reload ? '다시 연결' : '닫기'
    find('.alert button').onclick = () => {
      if (reload) location.reload()
      else el.hidden = true
    }
  }
  onLeave(() => life.abort())
  try {
    const owner = await openGallery(opts, worker)
    const { controller } = owner
    const status = find('.status')
    if (direct)
      bindTransport(find('#transport'), owner, displayError, (mode) => {
        transport = mode
        describe(main.dataset.renderer)
      })
    function describe(name) {
      const ui = { react: 'React', vue: 'Vue', dom: 'DOM' }[name] ?? framework
      const route = worker
        ? `${screen === 'wall' ? '공개 중계' : '관객 중계'} · ${labels[transport]} → ${engine} → Worker 메시지`
        : `${engine} → ${labels[transport]}`
      find('.route').textContent = direct
        ? `Go · ${labels[transport]} → 브라우저 Worker · Wasm → ${ui}`
        : `Go · ${labels[source]} → ${route} → ${ui}`
    }
    function changed(name) {
      const detached = name === 'off'
      describe(name)
      find('#inspect').disabled = detached
      metrics = undefined
      if (!detached) {
        find('#voters').textContent = '집계 대기'
        find('#round').textContent = '–'
        return
      }
      metrics = () => {
        const { observers, seq, generation, connected } = owner.inspect()
        status.classList.toggle('connected', connected)
        status.textContent = connected ? '연결됨' : terminal ? '연결 종료' : '재연결 중'
        const message = main.querySelector('.detached p')
        if (message)
          message.textContent = terminal
            ? '연결이 끝나 집계를 받을 수 없습니다. 페이지를 다시 열어 주세요.'
            : connected
              ? '이 탭의 업무는 계속 실행됩니다. 다른 관객으로 투표한 뒤 화면을 다시 골라 최신 집계를 확인하세요.'
              : '연결을 다시 여는 중입니다.'
        find('#voters').textContent = '화면 구독 ' + observers + '개'
        find('#round').textContent = '연결 ' + generation + ' · 순번 ' + seq
      }
      metrics()
    }
    function observe(v) {
      const connected = !!v.revision && v.code !== 'RECONNECTING'
      status.classList.toggle('connected', connected)
      const label = connected ? '연결됨' : v.code === 'RECONNECTING' ? '재연결 중' : '연결 종료'
      if (status.textContent !== label) status.textContent = label
      const p = v.rows[0]
      main.setAttribute('aria-busy', String(v.busy))
      main.dataset.sequence = p?.sequence ?? ''
      main.dataset.remaining = p?.remaining ?? ''
      find('#voters').textContent = p ? '총 ' + p.total + '명 참여' : '집계 대기'
      find('#round').textContent = p ? p.round + '회차' : '–'
      if (!connected) {
        find('#sample-value').textContent = '연결 대기'
        if (v.code !== 'RECONNECTING') displayError(errorText[v.code] ?? '연결을 다시 확인해 주세요.', true)
      }
    }
    bind(controller)
    async function send(action, input) {
      if (!action) return
      displayError('')
      try {
        const result = await controller.send(action, input)
        if (result.code) displayError(errorText[result.code] ?? '확인에 실패했습니다.')
      } catch (e) {
        if (terminal) return
        displayError(errorText[e.code] ?? '처리하지 못했습니다. 최신 상태를 확인해 주세요.')
      }
    }
    screens({ main, owner, send, mount, loaders, observe, changed, signal: life.signal })
  } catch {
    if (life.signal.aborted) return
    find('.status').textContent = '연결 실패'
    main.replaceChildren()
    displayError('전시실에 접속하지 못했습니다.', true)
  }
}
