import { useLayoutEffect, useRef, useState } from 'react'
import { calendar, won } from './ui.jsx'

const stages = { ordered: '주문 접수', printing: '제작 중', shipped: '발송 완료', cancelled: '취소 완료' }

function warning(code) {
  if (code === 'STALE_RESOURCE') return '주문 내역이 바뀌었습니다. 처음부터 다시 조회해 주세요.'
  if (code === 'BUSY') return '여러 화면에서 주문 내역을 동시에 조회 중입니다. 다른 조회가 끝나면 다시 시도해 주세요.'
  return '주문 내역을 불러오지 못했습니다. 잠시 후 다시 조회해 주세요.'
}

export function OrderList({ orders, onCancel, enabled }) {
  return (
    <ul className="orders">
      {orders.map((o) => (
        <li key={o.orderNumber} data-order={o.orderNumber}>
          <div>
            <small>
              {o.orderNumber} · {calendar(o.placedAt)}
            </small>
            <h3>{o.items}</h3>
            <span>{won(o.amountKrw)}</span>
          </div>
          <div>
            <strong>{stages[o.stage]}</strong>
            {onCancel && o.canCancel && (
              <button className="secondary" disabled={!enabled} onClick={() => onCancel(o.orderNumber)}>
                주문 취소
              </button>
            )}
          </div>
        </li>
      ))}
    </ul>
  )
}

// The popup owns only its current page and display lifetime. Starting a
// newer read, returning to recent orders or unmounting drops the prior page.
export function OrderPages({ query, review, children }) {
  const [selection, setSelection] = useState(null)
  const active = useRef(null)
  const tools = useRef(null)
  useLayoutEffect(() => () => active.current?.abort(), [query])

  function recent() {
    active.current?.abort()
    tools.current.focus()
    setSelection(null)
  }
  async function load(input, total) {
    active.current?.abort()
    const call = new AbortController()
    active.current = call
    tools.current.closest('dialog').scrollTop = 0
    tools.current.focus({ preventScroll: true })
    setSelection({ loading: true })
    try {
      const page = await query.orderHistory(input, { signal: call.signal })
      if (!call.signal.aborted) setSelection({ page, total: total ?? page.remaining })
    } catch (error) {
      if (!call.signal.aborted) setSelection({ error: error.code })
    }
  }

  if (!query) return children
  const page = selection?.page
  let content = children
  if (selection?.loading) {
    content = (
      <p className="muted" role="status">저장된 주문을 조회 중입니다.</p>
    )
  } else if (page) {
    const { total } = selection
    const offset = total - page.remaining
    const size = page.entries.length
    const range = size === 1 ? offset + 1 : `${offset + 1}–${offset + size}`
    const position = total === size ? `전체 주문 ${total}건` : `전체 ${total}건 중 ${range}번째`
    content = (
      <>
        <p className="muted" role="status">
          {total
            ? `${position} · 조회 시점 기준입니다. 취소는 최근 주문에서 할 수 있습니다.`
            : '아직 주문한 작품이 없습니다.'}
        </p>
        {page.nextCursor && (
          <button className="secondary history-next" onClick={() => load({ cursor: page.nextCursor }, total)}>
            이전 주문 보기
          </button>
        )}
        <OrderList orders={page.entries} />
      </>
    )
  } else if (selection) {
    content = (
      <p className="warning" role="alert">
        {warning(selection.error)}
      </p>
    )
  }
  return (
    <>
      <div className="history-tools" ref={tools} tabIndex={-1} role="group" aria-label="주문 내역 보기">
        {selection ? (
          <>
            <button className="secondary" onClick={recent}>최근 주문으로</button>
            <button className="secondary" onClick={() => load()}>처음부터 다시 조회</button>
            {review && <button className="secondary" onClick={review}>장바구니 검토</button>}
          </>
        ) : (
          <button className="secondary" onClick={() => load()}>전체 주문 보기</button>
        )}
      </div>
      {content}
    </>
  )
}
