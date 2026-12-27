// Render three independently selected tasks of one application.
import { useState } from 'react'
import { useTask } from './app.jsx'
import { Print, Icon, Avatar, calendar, won } from './ui.jsx'
function Report({ controller, store, link }) {
  const { view, feedback, send, can } = useTask(controller, store)
  const data = view.rows[0]
  const action = data?.paused ? 'pulse.resume' : 'pulse.pause'
  return (
    <section
      className="room-report"
      data-part="live"
      data-sequence={data?.sequence}
      data-clock={data?.asOf}
      aria-busy={view.busy}
    >
      <div className="room-intro">
        <h1>라이브 룸</h1>
        {data && (
          <span className={data.paused || view.code ? 'paused' : ''}>
            {view.code ? '갱신 지연' : data.paused ? '일시정지' : '실시간'}
          </span>
        )}
      </div>
      {feedback}
      {data && (
        <div className="room-stats">
          <a href={link('live')}>최근 {data.minutes}분</a>
          <span>
            주문{' '}
            <b data-metric="orderCount" data-value={data.orderCount}>
              {data.orderCount}건
            </b>
          </span>
          <span>
            주문 금액{' '}
            <b data-metric="revenueKrw" data-value={data.revenueKrw}>
              {won(data.revenueKrw)}
            </b>
          </span>
          <span>
            피드 활동{' '}
            <b data-metric="actionCount" data-value={data.actionCount}>
              {data.actionCount}건
            </b>
          </span>
          <button
            className="icon"
            aria-label={data.paused ? '실시간 재개' : '일시정지'}
            disabled={!can(action)}
            onClick={() => send(action)}
          >
            <Icon name={data.paused ? 'play' : 'pause'} fill size={20} />
          </button>
        </div>
      )}
    </section>
  )
}

function Prints({ controller, store, link }) {
  const { view, feedback, can, send } = useTask(controller, store)
  const [selected, setSelected] = useState()
  const data = view.rows[0]
  const work = data?.products.find((p) => p.sku === selected) ?? data?.products[0]
  return (
    <section
      className="room-store"
      data-part="shop"
      data-sequence={data?.sequence}
      aria-busy={view.busy}
      aria-label="프린트 스토어"
    >
      {feedback}
      {work && (
        <>
          <div className="room-product">
            <Print title={work.title} sku={work.sku} />
            <div className="room-info">
              <h2>{work.title}</h2>
              <strong>{won(work.unitKrw)}</strong>
              <p>남은 수량 {work.available}장</p>
              <button
                className="primary"
                disabled={!can('market.adjust') || !work.canAdd}
                onClick={() => send('market.adjust', { sku: work.sku, direction: 'add' })}
              >
                {work.canAdd ? '장바구니에 담기' : '더 담을 수 없습니다'}
              </button>
              <a href={link('shop')} data-total={data.totalKrw}>
                장바구니 {data.units}장 · {won(data.totalKrw)} <span aria-hidden="true">→</span>
              </a>
            </div>
          </div>
          <div role="group" className="thumbnails" aria-label="작품 선택">
            {data.products.map((p) => (
              <button
                key={p.sku}
                onClick={() => setSelected(p.sku)}
                aria-label={p.title}
                aria-pressed={p === work}
              >
                <Print sku={p.sku} />
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  )
}

function Conversation({ controller, store, link }) {
  const { view, feedback, can, send, waiting, confirming } = useTask(controller, store)
  const [draft, setDraft] = useState('')
  const data = view.rows[0]
  async function submit(e) {
    e.preventDefault()
    if (await send('social.publish', { sku: 'none', body: draft })) setDraft('')
  }
  return (
    <section
      className="room-feed panel"
      data-part="feed"
      data-sequence={data?.sequence}
      aria-busy={view.busy}
    >
      <div className="room-title">
        <h2>실시간 피드</h2>
        <a href={link('feed')}>
          전체 보기 <span aria-hidden="true">→</span>
        </a>
      </div>
      {feedback}
      {data && (
        <form onSubmit={submit}>
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            aria-label="게시글 내용"
            placeholder="작품 이야기를 들려주세요"
            required
            readOnly={waiting || confirming || !data}
          />
          <button className="primary" disabled={!can('social.publish')}>
            게시하기
          </button>
        </form>
      )}
      {data?.posts.slice(0, 3).map((p) => (
        <article key={p.postId} data-post={p.postId} aria-label={p.author + '의 게시글'}>
          <Avatar name={p.avatar} />
          <div>
            <strong>{p.author}</strong>{' '}
            <time dateTime={new Date(p.postedAt * 1000).toISOString()}>{calendar(p.postedAt)}</time>
            <p>{p.body}</p>
          </div>
          <button
            type="button"
            className="inline"
            disabled={!can('social.like')}
            aria-pressed={p.liked}
            aria-label={'좋아요 ' + p.likes}
            onClick={() => send('social.like', { postId: p.postId })}
          >
            <Icon name="heart" fill={p.liked} size={22} />
            {p.likes}
          </button>
        </article>
      ))}
      {data && !data.posts.length && <p>첫 글을 남겨보세요.</p>}
    </section>
  )
}

export function Overview({ section, link }) {
  return (
    <main id="content" className="frame room">
      <div className="room-catalog">
        <Report link={link} {...section('live')} />
        <Prints link={link} {...section('shop')} />
      </div>
      <Conversation link={link} {...section('feed')} />
    </main>
  )
}
