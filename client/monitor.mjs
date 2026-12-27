// No store subscription. A diagnostic cannot advance an engine, acquire an
// offer, start a connection or keep a detached renderer alive.
export function monitor(screen) {
  const row = document.createElement('aside')
  row.id = 'kkwari-tools'
  row.setAttribute('aria-label', '클라이언트 실행 기록')
  row.innerHTML = `<div class="rt-row"><button type="button" aria-haspopup="dialog" disabled><span aria-hidden="true">↗</span> 전송 기록</button><span class="rt-runtime">Worker 준비 중</span></div>`
  const open = row.querySelector('button')
  const caption = row.querySelector('.rt-runtime')
  const nav = row.firstElementChild
  if (!['host', 'wall'].includes(screen)) {
    for (const [path, title] of [
      ['room', '라이브 룸'],
      ['shared', '세 화면 비교'],
      ['vote', '관객 투표'],
    ]) {
      if (path === screen) continue
      const a = document.createElement('a')
      a.href = '/' + path
      a.textContent = title
      nav.append(a)
    }
  }
  document.body.append(row)
  const panel = document.createElement('dialog')
  panel.id = 'kkwari-monitor'
  panel.setAttribute('aria-labelledby', 'rt-name')
  panel.innerHTML = `<div class="rt-top"><h2 id="rt-name">이 탭의 전송 기록</h2><button type="button" aria-label="전송 기록 닫기">닫기</button></div>
 <p class="rt-context"></p>
 <dl></dl>
 <div class="rt-sub"><b>최근 32건</b><button type="button" id="rt-clear">여기부터 측정</button></div>
 <ol aria-label="최근 명령과 외부 전송"></ol>
 <p class="rt-note">UI 명령은 이 탭 안에서 처리합니다. HTTP는 업무 API 요청, WS는 보낸 업무 메시지, 연결은 WebSocket·SSE를 연 횟수입니다. 자산 다운로드와 수신·연결 유지 신호는 제외합니다.</p>`
  row.append(panel)
  const log = panel.querySelector('ol'),
    context = panel.querySelector('.rt-context')
  const totals = new Map()
  const modules = []
  let entries = [],
    start = performance.now()
  for (const [key, title] of [
    ['command', 'UI 명령'],
    ['http', 'HTTP'],
    ['ws', 'WS 발신'],
    ['open', '연결'],
  ]) {
    const cell = document.createElement('div')
    const label = document.createElement('dt'),
      count = document.createElement('dd')
    label.textContent = title
    count.dataset.counter = key
    count.textContent = '0'
    cell.append(label, count)
    panel.querySelector('dl').append(cell)
    totals.set(key, count)
  }
  function render() {
    log.replaceChildren()
    for (const [at, label, what] of entries) {
      const li = document.createElement('li')
      for (const value of [at, label, what]) {
        const span = document.createElement('span')
        span.textContent = value
        li.append(span)
      }
      log.append(li)
    }
    if (!entries.length) {
      const p = document.createElement('li')
      p.textContent = '새 명령을 기다리고 있습니다.'
      p.className = 'rt-empty'
      log.append(p)
    }
    log.scrollTop = 0
  }
  open.onclick = () => {
    render()
    panel.showModal()
  }
  panel.querySelector('button').onclick = () => panel.close()
  panel.querySelector('#rt-clear').onclick = () => {
    entries = []
    start = performance.now()
    for (const count of totals.values()) count.textContent = '0'
    render()
  }
  return (e) => {
    if (e.type === 'instance') {
      if (!modules.includes(e.id)) modules.push(e.id)
      caption.textContent = 'Worker 1개 · Wasm ' + modules.length + '개'
      context.textContent = '브라우저 Worker · ' + modules.join(' / ')
      return
    }
    if (e.tab) open.disabled = false
    if (e.type !== 'command' && e.type !== 'io') return
    const key = e.type === 'command' ? 'command' : e.kind
    const count = totals.get(key)
    count.textContent = String(Number(count.textContent) + 1)
    const label =
      key === 'command'
        ? 'UI → 엔진'
        : key === 'open'
          ? e.method + ' 연결'
          : key === 'ws'
            ? 'WS 발신'
            : e.method
    entries.unshift([((performance.now() - start) / 1000).toFixed(2) + '초', label, e.action ?? e.path])
    if (entries.length > 32) entries.pop()
    if (panel.open) render()
  }
}
