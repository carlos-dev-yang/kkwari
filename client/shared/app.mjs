// The three independent mounts receive the very same controller. present
// observes the object committed by each renderer, never reads the store.
import { bindTransport, onLeave } from '../../adapters/page.mjs'
import * as cards from './cards.mjs'
import { openGallery, guidance } from '../browser.mjs'
const $ = (id) => document.getElementById(id)
const set = (id, text) => {
  $(id).textContent = text
}
const main = $('app')
const actor = JSON.parse(main.dataset.accounts)
const peer = actor.find((person) => person.name !== main.dataset.actor)
$('other').href = peer.url + '/vote'
set('other', peer.label + '으로 열기 ↗')
const via = $('via')
via.value = new URL(location.href).searchParams.get('transport') === 'sse' ? 'sse' : 'ws'
via.disabled = true

const life = new AbortController()
let owner
const keys = ['react', 'vue', 'dom']
const subscriptions = new Map(),
  displayed = new Map()
let closed = false
function compare() {
  if (!owner || life.signal.aborted) return
  const { connected, generation, observers, seq } = owner.inspect()
  set('health', connected ? '연결됨' : closed ? '연결 종료' : '재연결 중')
  $('health').dataset.online = String(connected)
  set(
    'wire',
    '집계 버전 ' + ($('wire').dataset.version || '–') + ' · 연결 ' + generation + ' · 수신 순번 ' + seq,
  )
  set('counts', '구독 ' + observers + '개')
  const n = displayed.size
  const same = n === observers && n === subscriptions.size && new Set(displayed.values()).size === 1
  const label = !connected
    ? '집계 대기'
    : !subscriptions.size
      ? '모든 화면 분리됨'
      : !same
        ? '화면 갱신 중'
        : n === 1
          ? '1개 화면 연결'
          : n + '개 화면 · 같은 상태'
  const view = same ? displayed.values().next().value : undefined
  const retry = view && guidance(view).retry
  const action = $('check')
  action.hidden = !retry
  action.onclick = retry ? () => send(retry) : null
  set('equal', label)
  $('equal').dataset.match = String(connected && same)
  set('toggle', subscriptions.size === keys.length ? '모두 분리' : '모두 연결')
}
async function send(offer, input) {
  set('answer', '제출 중')
  try {
    const receipt = await owner.controller.send(offer, input)
    if (!closed) set('answer', receipt.code ? '결과 확인 필요' : '제출 시점 ' + receipt.rows[0].total + '명')
  } catch (e) {
    if (!closed) set('answer', e.code === 'RESULT_UNKNOWN' ? '저장 여부 미확인' : '다시 확인해 주세요')
  }
}
function mount(key, enabled) {
  if (subscriptions.has(key) === enabled) return
  const slot = $(key),
    area = slot.querySelector('.canvas'),
    button = slot.querySelector('.head button')
  const title = slot.querySelector('h2').textContent
  const change = enabled ? '분리' : '연결'
  button.textContent = change
  button.setAttribute('aria-label', title + ' ' + change)
  const empty = slot.querySelector('.detached')
  empty.hidden = enabled
  empty.textContent = '화면 분리됨'
  if (enabled) {
    const present = (view) => {
      displayed.set(key, view)
      slot.dataset.sequence = view.rows[0]?.sequence ?? ''
      slot.setAttribute('aria-busy', String(view.busy))
      compare()
    }
    subscriptions.set(key, cards[key]({ main: area, controller: owner.controller, send, present }))
  } else {
    subscriptions.get(key)()
    subscriptions.delete(key)
    displayed.delete(key)
    area.replaceChildren()
    delete slot.dataset.sequence
    slot.removeAttribute('aria-busy')
  }
  compare()
}
function trace(e) {
  // Full snapshots may skip intermediate tally revisions. A port sequence
  // also counts acknowledgements and is never a database version.
  if (e.kind === 'view') $('wire').dataset.version = e.source ?? ''
  if (e.kind === 'end') {
    closed = true
    set('answer', '연결 종료')
  }
  if (e.kind === 'retry') set('answer', '연결 복구 중')
  compare()
}
onLeave(() => {
  life.abort()
  for (const key of keys) mount(key, false)
})
async function start() {
  owner = await openGallery({
    base: '/shared',
    transport: via.value,
    signal: life.signal,
    trace,
    onObservers: compare,
  })
  bindTransport(via, owner, (message) => {
    set('link-status', message)
    $('link-status').hidden = !message
  })
  for (const key of keys) {
    const button = $(key).querySelector('.head button')
    button.onclick = () => mount(key, !subscriptions.has(key))
    button.disabled = false
    mount(key, true)
  }
  $('toggle').onclick = () => {
    const enable = subscriptions.size !== keys.length
    for (const key of keys) mount(key, enable)
  }
  $('toggle').disabled = false
}
start().catch(() => {
  if (life.signal.aborted) return
  set('health', '연결 실패')
  set('equal', '새로고침해 다시 연결하세요')
})
