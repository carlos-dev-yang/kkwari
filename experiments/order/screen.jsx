import { useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'

// Test-only measurements. No extra subscription while the pane is absent.
export const probe = window.probe = { mounted: false, readers: 0, review: [], back: [] }
const labels = { add: '블루 가든 한 장 추가', review: '검토', back: '수량 수정', order: '주문 확정', status: '결과 확인' }

function Panel({ current, submit, ack, checked }) {
  const { units, subtotal, shipping, total, reviewing, refreshing, actions, orders, send } = current
  useLayoutEffect(() => {
    probe.mounted = true
    probe.first = { actions, total, ack }
    return () => { probe.mounted = false }
  }, [])
  useLayoutEffect(() => {
    const now = performance.now()
    if (actions.includes('add')) probe.ready ??= now
    probe.order = actions.includes('order') ? () => send('order') : undefined
    // A heading can change in a busy frame. Finish only once the next
    // local action is actually available in the delayed view.
    if (probe.click && refreshing && reviewing === (probe.click.name === 'review')
        && actions.includes(reviewing ? 'back' : 'review')) {
      probe[probe.click.name].push(now - probe.click.at)
      probe.click = undefined
    }
  })
  return (
    <article data-refreshing={refreshing} data-reviewing={reviewing}>
      <h1>{reviewing ? '주문 확인' : '장바구니'}</h1>
      <p>블루 가든 <b data-units="">{units}</b>장</p>
      <p>상품 <b data-subtotal="">{subtotal}</b>원 + 배송 <b data-shipping="">{shipping}</b>원</p>
      <p>합계 <b data-total="">{total}</b>원</p>
      <p role="status">{refreshing && '최신 금액 확인 중'}</p>
      {Object.entries(labels).map(([key, label]) => (
        <button key={key} id={key} disabled={!actions.includes(key)} onClick={() => submit(send, key)}>
          {label}
        </button>
      ))}
      <p data-ack={ack}>제출 {ack}</p>
      <p>확인한 번호 <b data-checked="">{checked}</b></p>
      <ol>{orders.map(number => <li key={number}>{number}</li>)}</ol>
    </article>
  )
}

function Connected({ source, project, ...props }) {
  const current = project(useSyncExternalStore(source.subscribe, source.getSnapshot))
  return current?.actions && <Panel current={current} {...props} />
}

export function Shell({ current, source, project }) {
  const [visible, show] = useState(true)
  const [ack, setAck] = useState('없음')
  const [checked, setChecked] = useState('')
  useLayoutEffect(() => {
    probe.peek = () => (source ? project(source.getSnapshot()) : current)?.actions
    probe.ack = ack
  })
  async function submit(send, key) {
    if (probe.measuring && (key === 'review' || key === 'back'))
      probe.click = { name: key, at: performance.now() }
    if (key === 'order') setAck('확인 중')
    const result = await send(key)
    if (key === 'order') setAck('성공')
    if (key === 'status') setChecked(result.order)
  }
  const props = { submit, ack, checked }
  return <>
    <button id="toggle" onClick={() => show(!visible)}>{visible ? '화면 분리' : '화면 복귀'}</button>
    {visible && (source
      ? <Connected source={source} project={project} {...props} />
      : current.actions && <Panel current={current} {...props} />)}
  </>
}

export function mount(element) {
  createRoot(document.querySelector('main')).render(element)
}

export function external(reader, project) {
  const source = {
    getSnapshot: reader.getSnapshot,
    subscribe(notify) {
      const off = reader.subscribe(notify)
      probe.readers++
      return () => { off(); probe.readers-- }
    },
  }
  mount(<Shell source={source} project={project} />)
}
