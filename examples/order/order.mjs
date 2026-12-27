// @ts-check
import { readers, startKkwari } from './kkwari.js'

const sheet = document.getElementById('sheet')
const toggle = document.getElementById('toggle')
const review = document.getElementById('review')
const status = document.getElementById('status')
if (!sheet || !status || !(toggle instanceof HTMLButtonElement) || !(review instanceof HTMLButtonElement))
  throw Error('Missing order panel')

const won = new Intl.NumberFormat('ko-KR')
/** @param {number | undefined} value */
const money = value => value === undefined ? '' : won.format(value) + '원'
/** @type {(() => void) | undefined} */
let detach

// Only the displayed frame supplies a button. Never look up a newer action on click.
/** @param {import('./kkwari.js').Shown<'shop'> | undefined} frame */
const draw = frame => {
  const row = frame?.row
  for (const [id, value] of Object.entries({
    units: row ? row.units + '장' : '',
    subtotal: money(row?.subtotalKrw),
    shipping: money(row?.shippingKrw),
    total: money(row?.totalKrw),
  })) {
    const field = document.getElementById(id)
    if (field) field.textContent = value
  }
  const run = frame?.mutate.back ?? frame?.mutate.review
  // A native disabled button loses keyboard focus during a brief local command.
  // Keep focus while busy, but remove the handler whenever the offer disappears.
  review.disabled = !run && !(frame?.busy && document.activeElement === review)
  review.setAttribute('aria-disabled', String(!run))
  review.textContent = row?.reviewing ? '검토 닫기' : '금액 검토'
  const submit = () => run?.().catch(() => {
    if (review.onclick === submit) status.textContent = '표시가 바뀌었습니다. 다시 확인해 주세요.'
  })
  review.onclick = run ? submit : null
  status.textContent = frame?.code ? '최신 금액을 받아오지 못했습니다.'
    : !row ? '장바구니를 열고 있습니다.'
    : frame?.mutate.back && !frame.mutate.order ? '최신 금액 확인 중'
    : row.reviewing ? '금액을 검토하고 있습니다. 이 화면에서는 주문하지 않습니다.'
    : !row.units ? '다른 탭에서 블루 가든을 담아 보세요.'
    : row.reviewInvalidatedAt && frame?.mutate.review ? '장바구니가 바뀌었습니다. 다시 검토해 주세요.'
    : '스토어에서 수량을 바꾸면 요약도 갱신됩니다.'
}

const clear = () => {
  detach?.()
  detach = undefined
  draw(undefined)
  sheet.hidden = true
  toggle.setAttribute('aria-expanded', 'false')
  toggle.textContent = '요약 붙이기'
  status.textContent = '요약을 떼었습니다. 다른 탭에서 수량을 바꿔 보세요.'
}
// The SDK owns the app. Clear the display even if startup is still pending.
let ended = false
const end = (code = 'CLOSED') => {
  if (ended) return
  ended = true
  clear()
  toggle.onclick = null
  toggle.disabled = true
  toggle.hidden = true
  status.textContent = code === 'FORBIDDEN'
    ? '접근 권한이 바뀌었습니다. 새로고침해 주세요.'
    : '장바구니에 연결할 수 없습니다. 새로고침해 주세요.'
}
window.addEventListener('pagehide', () => end(), { once: true })

const start = async () => {
  const app = await startKkwari('shop', { observe(event) { if (event.type === 'terminal') end(event.code) } })
  if (ended) return
  const { shop } = readers(app.controller)
  const attach = () => {
    detach = shop.view.watch(draw)
    sheet.hidden = false
    toggle.setAttribute('aria-expanded', 'true')
    toggle.textContent = '요약 떼기'
  }
  toggle.disabled = false
  toggle.onclick = () => detach ? clear() : attach()
  attach()
}
await start().catch(() => end())
