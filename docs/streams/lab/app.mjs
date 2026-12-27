// This independent reader imports only the public ES module. The left
// output has a single writer (watch). The right value comes only from send.
import { openStream } from './kkwari-stream.mjs'
const $ = (id) => document.getElementById(id)
const rows = document.querySelector('tbody')
const vote = $('vote'),
  toggle = $('detach'),
  via = $('via')
const label = (button, text) => (button.querySelector('span').textContent = text)
const set = (id, text) => ($(id).textContent = text)
function connection(label, connected = false) {
  set('health', label)
  $('health').dataset.online = String(connected)
}
let stop
async function start() {
  stop?.()
  const life = new AbortController()
  stop = () => life.abort()
  rows.replaceChildren()
  connection('연결 중')
  toggle.disabled = vote.disabled = true
  vote.onclick = toggle.onclick = null
  delete vote.dataset.done
  delete toggle.dataset.received
  label(vote, '블루 가든 투표하기')
  label(toggle, '화면 분리')
  set('receipt', '–')
  set('latest', '–')
  set('outcome', '투표 전')
  set('observation', '집계 대기')
  let owner,
    detach,
    settled,
    last,
    base,
    closed = false
  const live = () => !life.signal.aborted && !closed
  function record(event, info) {
    base ??= performance.now()
    const elapsed = Math.max(0, performance.now() - base)
    const row = rows.insertRow()
    for (const value of [(elapsed / 1000).toFixed(2) + '초', event, info])
      row.insertCell().textContent = value
  }
  function end(code) {
    if (!live()) return
    closed = true
    detach?.()
    connection('연결 종료')
    toggle.disabled = vote.disabled = true
    vote.onclick = null
    label(vote, '투표 종료')
    delete vote.dataset.done
    last = settled = undefined
    set('latest', '–')
    set('receipt', '–')
    set('observation', '연결 종료')
    set('outcome', '새 실험을 열어 주세요')
    rows.replaceChildren()
    record('연결이 끝남', code)
  }
  function detached() {
    const { observers, seq } = owner.inspect()
    set('observation', '화면 구독 ' + observers + '개')
    toggle.dataset.received = String(seq)
  }
  function trace(t) {
    if (!live()) return
    if (t.kind === 'end') return end(t.code)
    if (!owner || t.kind !== 'view' || t.busy) return
    if (!detach) {
      detached()
      record('분리 중 수신', '순번 ' + t.seq)
    } else if (last) record(t.settles ? '내 투표가 반영됨' : '다른 관객이 투표함', last.total + '표')
  }
  try {
    // A new connection here intentionally starts a new, isolated experiment.
    owner = await openStream({ transport: via.value, signal: life.signal, retries: 0, trace })
  } catch (e) {
    end(e.code ?? 'DISCONNECTED')
    return
  }
  if (!live()) return
  const { controller } = owner
  connection('연결됨', true)
  async function submit(offer) {
    set('outcome', '회신 대기 중')
    try {
      const receipt = await controller.send(offer, { sku: 'blue' })
      if (!live()) return
      if (receipt.code || !receipt.rows[0]) throw new Error('VOTE_FAILED')
      settled = receipt
      const amount = receipt.rows[0].total + '표'
      set('receipt', amount)
      set('outcome', '내 표를 저장한 시점')
      record('내 명령이 완료됨', amount + ' 시점 확인')
      if (detach) describe()
    } catch (e) {
      if (!live()) return
      set('outcome', '결과 확인 필요')
      record('회신 미확인', e.code ?? 'VOTE_FAILED')
    }
  }
  function describe() {
    set(
      'observation',
      settled && !controller.isCurrent(settled)
        ? '다른 관객의 표까지 반영'
        : last.choice === 'blue'
          ? '서버에서 받은 최신 값'
          : '다른 관객의 표',
    )
  }
  function draw(view) {
    if (!live()) return
    if (!view.revision || !view.rows[0]) return end(view.code ?? 'DISCONNECTED')
    last = view.rows[0]
    set('latest', last.total + '표')
    describe()
    const offer = view.actions.find((x) => x.action === 'gallery.cast')
    const chosen = last.choice === 'blue'
    vote.disabled = chosen || !offer
    vote.dataset.done = String(chosen && !view.busy)
    label(vote, view.busy ? '회신 대기 중' : chosen ? '블루 가든 투표 완료' : '블루 가든 투표하기')
    vote.onclick = vote.disabled ? null : () => submit(offer)
  }
  function attach() {
    delete toggle.dataset.received
    label(toggle, '화면 분리')
    detach = controller.watch(draw, { signal: life.signal })
  }
  attach()
  if (!live()) return
  record('처음 연결', '관객 ' + last.total + '명')
  toggle.disabled = false
  toggle.onclick = () => {
    if (!detach) {
      attach()
      if (live()) record('화면을 다시 연결함', last.total + '표')
    } else {
      detach()
      detach = last = undefined
      vote.disabled = true
      vote.onclick = null
      delete vote.dataset.done
      label(vote, '화면 분리 중')
      label(toggle, '화면 연결')
      set('latest', '–')
      detached()
      record('화면을 분리함', '구독 ' + owner.inspect().observers + '개')
    }
  }
}
via.value = new URL(location.href).searchParams.get('transport') === 'sse' ? 'sse' : 'ws'
$('restart').onclick = start
via.onchange = () => {
  history.replaceState(null, '', '?transport=' + via.value)
  start()
}
window.addEventListener('pagehide', () => stop?.())
window.addEventListener('pageshow', (event) => {
  if (event.persisted) start()
})
start()
