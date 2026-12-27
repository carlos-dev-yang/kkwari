// Presentation only. Decimal form entries are sent to Rust verbatim.
const number = new Intl.NumberFormat('ko-KR')
export const money = (n) => number.format(n) + '원'
export const totalClass = (n) => (money(n).length > 8 ? 'total total-wide' : 'total')
export const ink = (e) => e.packs + '팩 · ' + e.vendorId.toUpperCase()
// Use the same integer range as the engine's public input schema.
export const choices = ({ minimum, maximum }) =>
  Array.from({ length: maximum - minimum + 1 }, (_, i) => minimum + i)
export function step(button, up) {
  const field = button.form.elements.copies
  if (up) field.stepUp()
  else field.stepDown()
  field.dispatchEvent(new Event('input', { bubbles: true }))
}
export function message(view) {
  if (view.receiptId) return '보관 완료 · ' + view.receiptId
  if (view.phase === 'pressUnknown') return '보관 결과를 확인하고 있습니다.'
  return (
    {
      UNAVAILABLE: '잉크 재고가 부족합니다. 부수나 색상 수를 줄여 보세요.',
      STALE_RESOURCE: '가격표가 바뀌었습니다. 견적을 다시 계산해 주세요.',
      FORBIDDEN: '이 작업에 필요한 권한이 없습니다.',
      TRANSPORT: '가격표를 받지 못했습니다. 다시 계산해 주세요.',
      INVALID_RESPONSE: '가격표를 확인할 수 없습니다. 다시 계산해 주세요.',
    }[view.code] ??
    {
      pressLoading: '가격표 조회 중…',
      pressSaving: '견적 보관 중…',
      pressChecking: '보관 확인 중…',
    }[view.phase] ??
    (view.code ? '처리할 수 없습니다. 다시 시도해 주세요.' : '')
  )
}
export function controls(store, displayError) {
  function handle(promise) {
    displayError('')
    return promise.catch((error) => displayError(error.code ?? 'TRANSPORT', error.diagnostic))
  }
  return {
    submit(form, view) {
      return handle(store.dispatchForm('press.estimate', [...new FormData(form)], view))
    },
    invoke(action, view) {
      return handle(store.dispatch(action, {}, view))
    },
  }
}
