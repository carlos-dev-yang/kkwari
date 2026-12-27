import { useEffect, useState } from 'react'
import { Avatar, Dialog, Icon, Print, calendar, won } from './ui.jsx'

const when = (now, at) => {
  const mins = Math.max(0, Math.floor((now - at) / 60))
  if (!mins) return '방금 전'
  if (mins < 60) return mins + '분 전'
  if (mins < 1440) return Math.floor(mins / 60) + '시간 전'
  return calendar(at)
}
function Suggestions({ works, choose }) {
  return (
    <ul className="works">
      {works.map((p) => {
        const content = (
          <>
            <Print sku={p.sku} />
            <span>
              <strong>{p.title}</strong>
              {won(p.unitKrw)}
            </span>
            <Icon name="arrow" />
          </>
        )
        return (
          <li key={p.sku}>
            {choose ? (
              <button type="button" onClick={() => choose(p)}>
                {content}
              </button>
            ) : (
              <a href={'/shop?sku=' + p.sku}>{content}</a>
            )}
          </li>
        )
      })}
    </ul>
  )
}
function Compose({ works, actor, send, can, waiting, limit }) {
  const [draft, setDraft] = useState(''),
    [attach, setAttach] = useState(null),
    [select, setSelect] = useState(false)
  const length = [...draft].length
  const over = limit != null && length > limit
  async function post(e) {
    e.preventDefault()
    if (await send('social.publish', { sku: attach?.sku ?? 'none', body: draft }, '글을 게시했습니다.')) {
      setDraft('')
      setAttach(null)
    }
  }
  return (
    <form className="panel compose" onSubmit={post}>
      <Avatar name={actor} />
      <div>
        <textarea
          aria-label="게시글 내용"
          rows="1"
          placeholder="오늘의 취향을 나눠보세요"
          required
          aria-invalid={over}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          readOnly={waiting}
        />
        {attach && (
          <div className="attachment">
            <Print sku={attach.sku} />
            <strong>{attach.title}</strong>
            <button
              type="button"
              className="icon"
              disabled={waiting}
              aria-label="작품 첨부 취소"
              onClick={() => setAttach(null)}
            >
              <Icon name="close" size={18} />
            </button>
          </div>
        )}
        <div className="compose-tools">
          <button type="button" className="inline" onClick={() => setSelect(true)} disabled={waiting}>
            <Icon name="plus" />
            {attach ? '작품 변경' : '작품 첨부'}
          </button>
          {draft && (
            <span className={over ? 'length warning' : 'length'}>
              {length}
              {limit != null ? '/' + limit : ''}
            </span>
          )}
          <button className="primary" disabled={!can('social.publish') || over}>
            게시하기
          </button>
        </div>
      </div>
      {select && (
        <Dialog title="작품 첨부" onClose={() => setSelect(false)}>
          <Suggestions
            works={works}
            choose={(item) => {
              setAttach(item)
              setSelect(false)
            }}
          />
        </Dialog>
      )}
    </form>
  )
}

function Entry({ post, work, comments, send, can, waiting, now, limit }) {
  const [reply, setReply] = useState(''),
    [expanded, setExpanded] = useState(false),
    [remove, setRemove] = useState(false)
  const { postId } = post
  const length = [...reply].length
  const over = limit != null && length > limit
  async function submit(e) {
    e.preventDefault()
    if (await send('social.comment', { postId, body: reply }, '댓글을 남겼습니다.')) setReply('')
  }
  return (
    <article aria-label={post.author + '의 게시글'} data-post={postId}>
      <div className="post-head">
        <Avatar name={post.avatar} />
        <div>
          <strong>{post.author}</strong>
          <time dateTime={new Date(post.postedAt * 1000).toISOString()} title={calendar(post.postedAt)}>
            {when(now, post.postedAt)}
          </time>
          <p className="post-copy">{post.body}</p>
        </div>
        {post.canDelete && (
          <button
            className="icon"
            aria-label="글 삭제"
            disabled={!can('social.delete')}
            onClick={() => setRemove(true)}
          >
            <Icon name="bin" size={19} />
          </button>
        )}
      </div>
      {post.photo === 'room' ? (
        <img
          className="feature-photo"
          src="/media/room.webp"
          width="1942"
          height="809"
          alt="햇빛이 비치는 거실의 파란 식물 그림과 원목 수납장"
        />
      ) : (
        work && (
          <a className="linked-print" href={'/shop?sku=' + work.sku}>
            <Print sku={work.sku} />
            <span>
              <strong>{work.title}</strong>
              {won(work.unitKrw)}
            </span>
            <Icon name="arrow" size={20} />
          </a>
        )
      )}
      <div className="post-tools">
        {work && post.photo === 'room' && (
          <a className="inline" href={'/shop?sku=' + work.sku}>
            {work.title}
            <Icon name="arrow" size={20} />
          </a>
        )}
        <button
          className="inline reaction"
          aria-label={'좋아요 ' + post.likes}
          aria-pressed={post.liked}
          disabled={!can('social.like')}
          onClick={() => send('social.like', { postId })}
        >
          <Icon name="heart" size={25} fill={post.liked} />
          {post.likes}
        </button>
        <button
          className="inline"
          aria-label={'댓글 ' + post.replyCount}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <Icon name="comment" size={25} />
          {post.replyCount}
        </button>
      </div>
      {expanded && (
        <div className="thread">
          {post.replyCount > comments.length && <small>최근 댓글 {comments.length}개를 표시합니다.</small>}
          {comments.map((c) => (
            <div key={c.commentId} className="comment">
              <strong>{c.author}</strong>
              <p>{c.body}</p>
            </div>
          ))}
          <form onSubmit={submit}>
            <input
              type="text"
              aria-label="댓글 내용"
              required
              value={reply}
              aria-invalid={over}
              onChange={(e) => setReply(e.target.value)}
              placeholder="댓글을 남겨보세요"
              readOnly={waiting}
            />
            <button className="primary" disabled={!can('social.comment') || over}>
              등록
            </button>
          </form>
          {reply && limit != null && (
            <div className={over ? 'length warning' : 'length'}>
              {length}/{limit}
            </div>
          )}
        </div>
      )}
      {remove && (
        <Dialog title="게시글을 삭제할까요?" onClose={() => setRemove(false)}>
          <p>글과 댓글이 함께 삭제됩니다.</p>
          <div className="button-row">
            <button className="secondary" onClick={() => setRemove(false)}>
              돌아가기
            </button>
            <button
              className="primary"
              disabled={!can('social.delete')}
              onClick={() => send('social.delete', { postId }, '글을 삭제했습니다.')}
            >
              삭제 확정
            </button>
          </div>
        </Dialog>
      )}
    </article>
  )
}

export function Feed({ data, actor, can, send, waiting, confirming, offer }) {
  const limit = (name) => offer(name)?.inputSchema.properties.body.maxLength
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    const timer = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 30000)
    return () => clearInterval(timer)
  }, [])
  return (
    <div className="social-grid">
      <section>
        <div className="feed-head">
          <h1>피드</h1>
          <div role="group" aria-label="피드 정렬">
            {['최신순', '인기순'].map((name, i) => (
              <button
                key={name}
                aria-pressed={data.popular === (i === 1)}
                disabled={!can('social.sort')}
                onClick={() => send('social.sort', { popular: i === 1 })}
              >
                {name}
              </button>
            ))}
          </div>
        </div>
        <Compose
          actor={actor}
          works={data.works}
          can={can}
          send={send}
          waiting={waiting || confirming}
          limit={limit('social.publish')}
        />
        {data.posts.map((post) => (
          <Entry
            key={post.postId}
            post={post}
            work={data.works.find((w) => w.sku === post.sku)}
            comments={data.comments.filter((c) => c.postId === post.postId)}
            send={send}
            can={can}
            waiting={waiting || confirming}
            limit={limit('social.comment')}
            now={now}
          />
        ))}
        {!data.posts.length && <p>첫 글을 남겨보세요.</p>}
        <p className="limit">최근 글 24개와 글마다 최근 댓글 4개를 표시합니다.</p>
      </section>
      <aside>
        <h2>인기 작품</h2>
        <Suggestions works={data.works.slice(0, 3)} />
      </aside>
    </div>
  )
}
