// Presentation choices only. The renderer has no transition table, HTTP
// calls, retry policy or mutable copy of the business data.
import { bind } from '../adapters/web.mjs'
import { $, node } from './dom.mjs'
import { clock, schedule } from './display.mjs'
import { workshopEvent } from './subject.mjs'

const messages = {
  ready: '제안을 만든 뒤 직접 승인해야 예약이 확정됩니다.',
  soldOut: '남은 좌석이 없습니다.',
  loading: '워크숍 정보를 조회하고 있습니다.',
  preparing: '한 자리에 대한 제안을 만들고 있습니다.',
  recoveringProposal: '응답을 받지 못했습니다. 제안 내역을 확인합니다.',
  awaitingConfirmation: '아직 좌석을 확보하지 않았습니다. 제안 내용을 검토해 주세요.',
  submitting: '예약 확정 요청을 보냈습니다.',
  declining: '제안을 거절하고 있습니다.',
  outcomeUnknown: '결과를 받지 못했습니다. 마지막으로 확인한 좌석 수입니다.',
  confirmed: '예약이 확정됐습니다. 워크숍에서 만나요!',
  conflict: '다른 사용자가 먼저 예약했습니다. 내 예약은 확정되지 않았습니다.',
  closed: '제안이 종료됐습니다. 예약된 좌석은 없습니다.',
  unavailable: '응답을 확인할 수 없습니다. 마지막으로 받은 정보입니다.',
  revoked: '권한이 변경되어 실행을 중단했습니다.',
}

function review(view, approve, decline) {
  const { workshop, operation } = view
  const fields = [
    ['워크숍', workshop.title],
    ['일시', schedule(workshop)],
    ['장소', workshop.venue],
    ['수량', operation.quantity + '매 · 무료'],
    ['승인 기한', clock(operation.expiresAt) + '까지 (한국 시간)'],
  ]
  $('terms').replaceChildren(...fields.flatMap(([key, val]) => [node('dt', key), node('dd', val)]))
  for (const [id, act] of [
    ['approve', approve],
    ['decline', decline],
  ]) {
    $(id).disabled = !act.enabled
    $(id).onclick = () => {
      $('review').close()
      act.run()
    }
  }
  $('review').addEventListener(
    'close',
    () => {
      if (!$('primary').disabled) $('primary').focus({ preventScroll: true })
    },
    { once: true },
  )
  $('review').showModal()
}

export function bookingView(session, view, execute) {
  if (view.phase === 'blank') return
  const w = view.workshop
  if (w) {
    if (!document.querySelector('script[type="application/ld+json"]')) {
      const ld = document.createElement('script')
      ld.type = 'application/ld+json'
      ld.textContent = JSON.stringify(workshopEvent(w))
      const alternate = document.createElement('link')
      Object.assign(alternate, { rel: 'alternate', type: 'application/json', href: '/workshop.json' })
      document.head.append(ld, alternate)
    }
    $('title').textContent = w.title
    $('date').textContent = schedule(w)
    $('date').dateTime = w.startsAt
    $('venue').textContent = w.venue
    $('seats').textContent = '잔여 ' + w.remainingSeats + '석'
  }
  const button = $('primary')
  const hint = $('hint')
  hint.dataset.phase = view.phase
  hint.textContent = messages[view.phase] ?? ''
  const action = (key, input) => {
    const c = bind(session, key, input, view)
    return { enabled: c.enabled, run: () => execute(c.run) }
  }
  const target = { workshopId: w?.workshopId ?? $('reservation').dataset.workshop }
  const prepare = action('reservation.prepare', { ...target, quantity: 1 })
  const approve = action('reservation.confirm')
  const decline = action('reservation.decline')
  const status = action('reservation.status', target)
  const refresh = action('workshop.read', target)
  const offer = (label, fn) => {
    $('label').textContent = label
    button.disabled = !fn
    button.onclick = fn ?? null
  }
  if (prepare.enabled) offer('예약 제안 만들기', prepare.run)
  else if (approve.enabled || decline.enabled)
    offer('제안 검토하기', () => review(view, approve, decline))
  else if (status.enabled) {
    if (view.userGuidance === 'reviewProposal')
      hint.textContent = '현재 권한으로는 제안과 조회만 할 수 있습니다.'
    offer('결과 다시 확인', status.run)
  } else if (refresh.enabled) {
    if (view.phase === 'ready') hint.textContent = '현재 권한으로는 공개된 정보만 볼 수 있습니다.'
    offer('워크숍 다시 조회', refresh.run)
  } else offer(view.phase === 'revoked' ? '접근 권한 없음' : '처리 중')
}

export function quoteInput() {
  return [...new FormData($('estimate')).entries()]
}

export function editionView(session, view, execute) {
  const form = $('estimate')
  const quote = view.quote
  if (quote) {
    form.elements.copies.value = quote.copies
    form.elements.inks.value = quote.inks
    $('sheets').textContent = '종이 ' + quote.sheets + '장 · 인쇄 ' + quote.impressions + '회'
    $('cost').textContent = quote.totalKrw.toLocaleString('ko-KR') + '원'
  }
  form.onsubmit = (event) => {
    event.preventDefault()
    const entries = quoteInput()
    execute(() => session.dispatchForm('edition.quote', entries, view))
  }
  const undo = bind(session, 'edition.undo', {}, view)
  $('undo').disabled = !undo.enabled
  $('undo').onclick = () => execute(undo.run)
}
