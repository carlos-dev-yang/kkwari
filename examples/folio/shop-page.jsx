import { useState } from 'react'
import { Dialog, Icon, Print, won } from './ui.jsx'
import { OrderList, OrderPages } from './order-history.jsx'

const genres = { all: '전체', art: '아트 프린트', photo: '포토 프린트', riso: '리소그래프' }

function Catalog({ items, add, select, enabled }) {
  const [filter, setFilter] = useState('all'),
    [sort, setSort] = useState('default')
  const [search, setSearch] = useState(false),
    [query, setQuery] = useState('')
  const gallery = items.filter(
    (p) => (filter === 'all' || p.category === filter) && p.title.includes(query.trim()),
  )
  if (sort !== 'default')
    gallery.sort((a, b) => (sort === 'low' ? a.unitKrw - b.unitKrw : b.unitKrw - a.unitKrw))
  return (
    <section className="catalog">
      <h1>프린트 스토어</h1>
      <div className="options">
        <div className="filters" role="group" aria-label="작품 분류">
          {Object.entries(genres).map(([id, label]) => (
            <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>
              {label}
            </button>
          ))}
        </div>
        <div className="search-tools">
          <button
            className="icon"
            aria-label="작품 검색"
            aria-expanded={search}
            onClick={() => {
              setSearch(!search)
              setQuery('')
            }}
          >
            <Icon name={search ? 'close' : 'search'} size={25} />
          </button>
          <label className="sort">
            <select aria-label="작품 정렬" value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="default">추천순</option>
              <option value="low">낮은 가격순</option>
              <option value="high">높은 가격순</option>
            </select>
            <Icon name="down" size={18} />
          </label>
        </div>
      </div>
      {search && (
        <input
          autoFocus
          className="query"
          type="search"
          aria-label="작품명"
          placeholder="작품명으로 검색"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setSearch(false)
              setQuery('')
            }
          }}
        />
      )}
      {gallery.length === 0 ? (
        <p className="empty">검색 결과가 없습니다.</p>
      ) : (
        <ul className="gallery">
          {gallery.map((p) => (
            <li key={p.sku} data-sku={p.sku}>
              <button className="product" onClick={() => select(p.sku)}>
                <Print sku={p.sku} />
                <strong>{p.title}</strong>
                <span className="price">{won(p.unitKrw)}</span>
                <span className="sr">상세 보기</span>
              </button>
              <button
                className="add icon"
                aria-label={p.title + ' 담기'}
                title={p.canAdd ? '한 장 담기' : '더 담을 수 없습니다'}
                disabled={!enabled || !p.canAdd}
                onClick={() => add(p.sku, 'add')}
              >
                <Icon name="plus" size={21} />
              </button>
              {!p.canAdd && <span className="availability">남은 수량 {p.available}장</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
function Totals({ data }) {
  return (
    <dl className="totals">
      <div>
        <dt>상품 금액</dt>
        <dd>{won(data.subtotalKrw)}</dd>
      </div>
      <div>
        <dt>
          배송비
          <small>기본 {won(data.baseShippingKrw)} · {won(data.freeShippingFromKrw)} 이상 무료</small>
        </dt>
        <dd>{data.units === 0 ? '—' : data.shippingKrw ? won(data.shippingKrw) : '무료'}</dd>
      </div>
      <div>
        <dt>합계</dt>
        <dd data-total={data.totalKrw}>{won(data.totalKrw)}</dd>
      </div>
    </dl>
  )
}
function CartItems({ items, adjust, enabled }) {
  return (
    <ul className="cart-items">
      {items.map((p) => (
        <li key={p.sku} className="cart-line">
          <Print sku={p.sku} />
          <div className="cart-desc">
            <strong>{p.title}</strong>
            <span>
              {won(p.lineKrw)}
              {!adjust && ' · ' + p.quantity + '장'}
            </span>
            {p.shortage && <p className="warning">재고 {p.available}장</p>}
            {adjust && (
              <div className="stepper">
                <button
                  aria-label={p.title + ' 한 장 빼기'}
                  disabled={!enabled || !p.canDecrease}
                  onClick={() => adjust(p.sku, 'less')}
                >
                  <Icon name="minus" size={17} />
                </button>
                <span>{p.quantity}</span>
                <button
                  aria-label={p.title + ' 한 장 더하기'}
                  disabled={!enabled || !p.canAdd}
                  onClick={() => adjust(p.sku, 'add')}
                >
                  <Icon name="plus" size={17} />
                </button>
              </div>
            )}
          </div>
          {adjust && (
            <button
              className="icon"
              aria-label={p.title + ' 삭제'}
              disabled={!enabled}
              onClick={() => adjust(p.sku, 'remove')}
            >
              <Icon name="close" size={20} />
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}
function History({ data, query, review, send, can, waiting, onClose }) {
  const { orders, outcome, subject } = data
  const older =
    (outcome === 'order' || outcome === 'cancel') && !orders.some((o) => o.orderNumber === subject)
  const [cancel, setCancel] = useState(null)
  const selected = orders.find((p) => p.orderNumber === cancel && p.canCancel)
  if (selected)
    return (
      <Dialog title="주문을 취소할까요?" onClose={() => !waiting && setCancel(null)}>
        <strong>{selected.items}</strong>
        <p>
          {won(selected.amountKrw)} · {selected.orderNumber}
        </p>

        <div className="button-row">
          <button className="secondary" disabled={waiting} onClick={() => setCancel(null)}>
            돌아가기
          </button>
          <button
            className="primary"
            disabled={!can('market.cancel')}
            onClick={async () => {
              if (await send('market.cancel', { orderNumber: selected.orderNumber }, '주문을 취소했습니다.'))
                setCancel(null)
            }}
          >
            취소 확정
          </button>
        </div>
      </Dialog>
    )
  return (
    <Dialog title="내 주문" onClose={onClose} wide>
      <OrderPages query={query} review={review && !waiting ? () => send(review) : undefined}>
        {orders.length === 0 ? (
          <p className="empty">아직 주문한 작품이 없습니다.</p>
        ) : (
          <>
            {older && (
              <p role="status" className="confirmed">
                {subject} · {outcome === 'order' ? '주문 접수' : '주문 취소'}를 확인했습니다. 최근 목록 이전의
                주문입니다.
              </p>
            )}
            <p className="muted">최근 30건까지 표시합니다. 제작이 시작되기 전에 취소할 수 있습니다.</p>
            <OrderList orders={orders} onCancel={setCancel} enabled={can('market.cancel')} />
          </>
        )}
      </OrderPages>
    </Dialog>
  )
}
// Dismissal is local to this notice. Rust identifies the review interruption
// independently of which renderer happened to be present during the change.
function ChangeNotice({ clear, hidden, dismiss }) {
  const [seen, setSeen] = useState(false)
  if (hidden || seen) return null
  return (
    <div className="problem review-change" role="status">
      <span>
        {clear
          ? '장바구니가 갱신되어 비우기를 중단했습니다. 변경된 내용을 확인해 주세요.'
          : '장바구니가 갱신되어 주문 확인을 닫았습니다. 변경된 내용을 확인해 주세요.'}
      </span>
      <button className="icon" aria-label="안내 닫기" onClick={clear ? dismiss : () => setSeen(true)}>
        <Icon name="close" size={18} />
      </button>
    </div>
  )
}
export function Shop({ data, query, send, can, offer, waiting, problem }) {
  const initial = new URLSearchParams(location.search).get('sku')
  const [sku, setSku] = useState(initial),
    [panel, setPanel] = useState(null)
  // Keep a destructive prompt attached to its original controller offer.
  // A new frame may have a different basket even when its item count is equal.
  const clearing = panel?.clear
  const staleClear = clearing && clearing !== offer('market.clear')
  const active = data.products.find((p) => p.sku === sku)
  const items = data.products.filter((p) => p.quantity > 0)
  const adjust = (sku, direction) => {
    if (staleClear) dismiss()
    return send('market.adjust', { sku, direction })
  }
  function dismiss() {
    setPanel(null)
  }
  function closeProduct() {
    setSku(null)
    if (initial) {
      const here = new URL(location.href)
      here.searchParams.delete('sku')
      history.replaceState(history.state, '', here)
    }
  }
  const review = () => {
    dismiss()
    send('market.review')
  }
  const back = () => send('market.back')
  const cart = (
    <>
      <div className="cart-head">
        <h2>
          장바구니 <span>{data.units}</span>
        </h2>
        <button onClick={() => setPanel({ clear: offer('market.clear') })} disabled={!can('market.clear')}>
          비우기
        </button>
      </div>
      {items.length ? (
        <CartItems items={items} adjust={adjust} enabled={can('market.adjust')} />
      ) : (
        <div className="empty cart-empty">
          <Icon name="bag" size={40} />
          <p>장바구니가 비어 있습니다.</p>
          <span>작품 옆의 + 버튼으로 담아보세요.</span>
        </div>
      )}
      {data.shortage && <p className="warning">재고보다 많이 담긴 작품의 수량을 조절해 주세요.</p>}
      <Totals data={data} />
      <button className="primary checkout" onClick={review} disabled={!can('market.review')}>
        주문하기
      </button>
      <button className="history" onClick={() => setPanel('orders')}>
        <Icon name="receipt" size={24} />내 주문
        <Icon name="right" size={21} />
      </button>
    </>
  )
  return (
    <>
      {data.reviewInvalidatedAt > 0 && (
        <ChangeNotice key={data.reviewInvalidatedAt} hidden={waiting || problem || staleClear} />
      )}
      {staleClear && <ChangeNotice clear hidden={waiting || problem} dismiss={dismiss} />}
      <div className="shop-grid">
        <Catalog items={data.products} add={adjust} enabled={can('market.adjust')} select={setSku} />
        <aside className="panel desktop-cart cart" aria-label="장바구니">
          {cart}
        </aside>
      </div>
      <div className="mobile-actions">
        <button className="secondary" onClick={() => setPanel('orders')}>
          <Icon name="receipt" size={19} />내 주문
        </button>
        <button className="primary" onClick={() => setPanel('cart')}>
          <Icon name="bag" size={20} />
          장바구니 {data.units}
          {data.units > 0 ? ' · ' + won(data.totalKrw) : ''}
        </button>
      </div>
      {active && (
        <Dialog title={active.title} onClose={closeProduct}>
          <div className="detail">
            <Print sku={active.sku} title={active.title} />
            <div className="detail-desc">
              <span>
                {genres[active.category]} · 남은 수량 {active.available}장
              </span>
              <strong>{won(active.unitKrw)}</strong>
            </div>
            <button
              className="primary"
              disabled={!can('market.adjust') || !active.canAdd}
              onClick={async () => {
                if (await adjust(active.sku, 'add')) closeProduct()
              }}
            >
              장바구니에 담기
            </button>
          </div>
        </Dialog>
      )}
      {panel === 'cart' && (
        <Dialog title="담은 작품" onClose={dismiss}>
          <div className="cart">{cart}</div>
        </Dialog>
      )}
      {clearing && !staleClear && (
        <Dialog title="장바구니를 비울까요?" onClose={dismiss}>
          <p>담아 둔 작품 {data.units}장을 모두 뺍니다.</p>
          <div className="button-row">
            <button className="secondary" onClick={dismiss}>
              돌아가기
            </button>
            <button
              className="primary"
              disabled={!can('market.clear')}
              onClick={() => {
                dismiss()
                send(clearing)
              }}
            >
              모두 비우기
            </button>
          </div>
        </Dialog>
      )}
      {data.reviewing && (
        <Dialog title="주문 확인" onClose={back}>
          <CartItems items={items} />
          <Totals data={data} />
          {can('market.back') && !can('market.order') ? (
            <p role="status" className="muted">
              최신 금액과 재고를 확인하고 있습니다. 확인 전에는 주문을 확정할 수 없습니다.
            </p>
          ) : (
            <p className="muted">로컬 테스트 주문입니다. 실제 결제와 배송은 진행되지 않습니다.</p>
          )}

          <div className="button-row">
            <button className="secondary" onClick={back} disabled={!can('market.back')}>
              수량 수정
            </button>
            <button
              className="primary"
              disabled={!can('market.order')}
              onClick={async () => {
                dismiss()
                if (await send('market.order')) setPanel('orders')
              }}
            >
              {waiting ? '처리 중' : '주문 확정'}
            </button>
          </div>
        </Dialog>
      )}
      {panel === 'orders' && (
        <History
          data={data}
          query={query}
          review={offer('market.review')}
          send={send}
          can={can}
          waiting={waiting}
          onClose={dismiss}
        />
      )}
    </>
  )
}
